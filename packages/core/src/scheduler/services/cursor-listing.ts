import type { Collection, Document, WithId } from "mongodb";

import {
  documentToPersistedJob,
  CursorDirection,
  JobCursorSortDirection,
  JobCursorSortField,
} from "@/jobs";
import type { CursorOptions, CursorPage, JobCursorSort, JobSummaryPage } from "@/jobs";
import { InvalidJobQueryError, toConnectionError } from "@/shared";

import { buildCursorFilterQuery } from "../job-filter.js";
import { cursorDate, encodeCursor, seek } from "./job-cursor.js";

type ListedDocument = WithId<Document> & { readonly cursorDate: string | null };

const MAX_PAGE_SIZE = 1000;

const DEFAULT_SORT: JobCursorSort = {
  by: JobCursorSortField.IDENTIFIER,
  direction: JobCursorSortDirection.ASC,
};

const SORT_FIELDS: ReadonlySet<unknown> = new Set(Object.values(JobCursorSortField));

const SORT_DIRECTIONS: ReadonlySet<unknown> = new Set(Object.values(JobCursorSortDirection));

const DIRECTIONS: ReadonlySet<unknown> = new Set(Object.values(CursorDirection));

const prepareRead = (options: CursorOptions) => {
  const { limit = 50, filter = {}, cursor = null } = options;
  const sort = options.sort ?? DEFAULT_SORT;
  const direction = options.direction ?? CursorDirection.FORWARD;

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new InvalidJobQueryError(`limit must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }

  if (!SORT_FIELDS.has(sort.by) || !SORT_DIRECTIONS.has(sort.direction)) {
    throw new InvalidJobQueryError("sort must have a supported field and direction");
  }

  if (!DIRECTIONS.has(direction)) {
    throw new InvalidJobQueryError("direction must be forward or backward");
  }

  const isForward = direction === CursorDirection.FORWARD;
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

/** Lists jobs page by page. Full jobs and summaries use the same cursors. */
export class CursorListing {
  private readonly collection: Collection;
  constructor(collection: Collection) {
    this.collection = collection;
  }
  async getJobsWithCursor<T = unknown>(options: CursorOptions = {}): Promise<CursorPage<T>> {
    return await this.readPage<T>(options);
  }
  /** Does not read the payloads. */
  async getJobSummariesWithCursor(options: CursorOptions = {}): Promise<JobSummaryPage> {
    const page = await this.readPage(options, [{ $unset: "data" }]);

    return { ...page, jobs: page.jobs.map(({ data: _data, ...summary }) => summary) };
  }
  private async readPage<T>(
    options: CursorOptions,
    projection: readonly { readonly $unset: "data" }[] = [],
  ): Promise<CursorPage<T>> {
    const { limit, sort, isForward, hasStart, query, mongoSort } = prepareRead(options);
    let documents: ListedDocument[];

    try {
      documents = await this.collection
        .aggregate<ListedDocument>(
          [
            { $match: query },
            { $sort: mongoSort },
            // One more tells whether there is another page.
            { $limit: limit + 1 },
            ...projection,
            { $set: { cursorDate: cursorDate(sort.by) } },
          ],
          { maxTimeMS: 30_000 },
        )
        .toArray();
    } catch (error) {
      throw toConnectionError("list jobs", error);
    }

    const hasMore = documents.length > limit;
    const page = documents.slice(0, limit);
    const last = page.at(-1);
    const jobs = page.map((document) => documentToPersistedJob<T>(document));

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
