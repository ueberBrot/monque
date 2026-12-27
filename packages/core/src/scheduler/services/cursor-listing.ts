import type { Collection, Document, WithId } from "mongodb";

import { documentToJob } from "@/jobs";
import type { CursorOptions, CursorPage, JobCursorSort, JobSummaryPage } from "@/jobs";
import { InvalidJobQueryError, toConnectionError } from "@/shared";

import { buildCursorFilterQuery, EXACT_NAMES } from "../job-filter.js";
import type { EnsureReady } from "./initialization.js";
import { cursorDate, encodeCursor, seek } from "./job-cursor.js";

type ListedDocument = WithId<Document> & { readonly cursorDate: string | null };

const MAX_PAGE_SIZE = 1000;

const DEFAULT_SORT: JobCursorSort = { by: "identifier", direction: "asc" };

const SORT_FIELDS: ReadonlySet<unknown> = new Set<JobCursorSort["by"]>([
  "identifier",
  "createdAt",
  "updatedAt",
  "nextRunAt",
]);

const SORT_DIRECTIONS: ReadonlySet<unknown> = new Set<JobCursorSort["direction"]>(["asc", "desc"]);

const DIRECTIONS: ReadonlySet<unknown> = new Set<CursorOptions["direction"]>([
  "forward",
  "backward",
]);

const OPTION_KEYS = {
  cursor: true,
  limit: true,
  direction: true,
  filter: true,
  sort: true,
} as const satisfies Record<keyof CursorOptions, true>;

const prepareRead = (options: CursorOptions) => {
  // `listJobs({ status })` would otherwise read the jobs of every status.
  const unknownKey = Object.keys(options).find((key) => !Object.hasOwn(OPTION_KEYS, key));

  if (unknownKey !== undefined) {
    throw new InvalidJobQueryError(`Unknown option "${unknownKey}"`);
  }

  const { limit = 50, filter = {}, cursor = null } = options;
  const sort = options.sort ?? DEFAULT_SORT;
  const direction = options.direction ?? "forward";

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new InvalidJobQueryError(`limit must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }

  if (!SORT_FIELDS.has(sort.by) || !SORT_DIRECTIONS.has(sort.direction)) {
    throw new InvalidJobQueryError("sort must have a supported field and direction");
  }

  if (!DIRECTIONS.has(direction)) {
    throw new InvalidJobQueryError("direction must be forward or backward");
  }

  const isForward = direction === "forward";
  const { after, mongoSort } = seek(cursor === "" ? null : cursor, sort, isForward);

  return {
    limit,
    sort,
    isForward,
    mongoSort,
    hasStart: after !== null,
    query: { ...buildCursorFilterQuery(filter), ...after },
  } as const;
};

interface ListingDependencies {
  readonly collection: Collection;
  readonly ensureReady: EnsureReady;
}

/** Lists jobs page by page. Full jobs and summaries use the same cursors. */
export class CursorListing {
  private readonly ctx: ListingDependencies;
  constructor(ctx: ListingDependencies) {
    this.ctx = ctx;
  }
  async listJobs<T = unknown>(options: CursorOptions = {}): Promise<CursorPage<T>> {
    return await this.readPage<T>(options);
  }
  /** Does not read the payloads. */
  async listJobSummaries(options: CursorOptions = {}): Promise<JobSummaryPage> {
    const page = await this.readPage(options, [{ $unset: "data" }]);

    return { ...page, jobs: page.jobs.map(({ data: _data, ...summary }) => summary) };
  }
  private async readPage<T>(
    options: CursorOptions,
    projection: readonly { readonly $unset: "data" }[] = [],
  ): Promise<CursorPage<T>> {
    const { limit, sort, isForward, hasStart, query, mongoSort } = prepareRead(options);
    let documents: ListedDocument[];
    await this.ctx.ensureReady();

    try {
      documents = await this.ctx.collection
        .aggregate<ListedDocument>(
          [
            { $match: query },
            { $sort: mongoSort },
            // One more tells whether there is another page.
            { $limit: limit + 1 },
            ...projection,
            { $set: { cursorDate: cursorDate(sort.by) } },
          ],
          { maxTimeMS: 30_000, ...("name" in query && EXACT_NAMES) },
        )
        .toArray();
    } catch (error) {
      throw toConnectionError("list jobs", error);
    }

    const hasMore = documents.length > limit;
    const page = documents.slice(0, limit);
    const last = page.at(-1);
    const jobs = page.map((document) => documentToJob<T>(document));

    if (!isForward) {
      jobs.reverse();
    }

    return {
      jobs,
      cursor: last ? encodeCursor(last, sort) : null,
      hasNextPage: isForward ? hasMore : hasStart,
      hasPreviousPage: isForward ? hasStart : hasMore,
    };
  }
}
