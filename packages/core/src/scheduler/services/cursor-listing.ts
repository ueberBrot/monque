import type { Collection, Document, Filter, WithId } from "mongodb";

import {
  documentToPersistedJob,
  CursorDirection,
  JobCursorSortDirection,
  JobCursorSortField,
} from "@/jobs";
import type { CursorOptions, CursorPage, JobCursorSort, JobSummaryPage } from "@/jobs";
import { InvalidJobQueryError, toConnectionError } from "@/shared";

import { buildCursorFilterQuery } from "../job-filter.js";
import { decodeCursor, encodeCursor } from "./job-cursor.js";
import type { CursorPosition } from "./job-cursor.js";

const MAX_PAGE_SIZE = 1000;

const DEFAULT_SORT: JobCursorSort = {
  by: JobCursorSortField.IDENTIFIER,
  direction: JobCursorSortDirection.ASC,
};

/** The jobs after a position. The ID decides between jobs with the same date. */
const afterPosition = (
  { by }: JobCursorSort,
  { id, date }: CursorPosition,
  operator: "$gt" | "$lt",
): Filter<Document> =>
  date === null
    ? { _id: { [operator]: id } }
    : { $or: [{ [by]: { [operator]: date } }, { [by]: date, _id: { [operator]: id } }] };

const prepareRead = (options: CursorOptions) => {
  const { limit = 50, filter = {}, sort = DEFAULT_SORT, cursor = "" } = options;
  const isForward = (options.direction ?? CursorDirection.FORWARD) === CursorDirection.FORWARD;

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new InvalidJobQueryError(`limit must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }

  const start = cursor === "" ? null : decodeCursor(cursor, sort);
  const ascending = (sort.direction === JobCursorSortDirection.ASC) === isForward;
  const order = ascending ? 1 : -1;

  return {
    limit,
    sort,
    isForward,
    hasStart: start !== null,
    query: {
      ...buildCursorFilterQuery(filter),
      ...(start && afterPosition(sort, start, ascending ? "$gt" : "$lt")),
    },
    mongoSort: {
      ...(sort.by !== JobCursorSortField.IDENTIFIER && { [sort.by]: order }),
      _id: order,
    },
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
    const page = await this.readPage(options, { data: 0 });

    return { ...page, jobs: page.jobs.map(({ data: _data, ...summary }) => summary) };
  }
  private async readPage<T>(
    options: CursorOptions,
    projection?: { readonly data: 0 },
  ): Promise<CursorPage<T>> {
    const { limit, sort, isForward, hasStart, query, mongoSort } = prepareRead(options);
    let documents: WithId<Document>[];

    try {
      documents = await this.collection
        .find(query, {
          sort: mongoSort,
          // One more tells whether there is another page.
          limit: limit + 1,
          maxTimeMS: 30_000,
          ...(projection && { projection }),
        })
        .toArray();
    } catch (error) {
      throw toConnectionError("list jobs", error);
    }

    const hasMore = documents.length > limit;
    const jobs = documents.slice(0, limit).map((document) => documentToPersistedJob<T>(document));

    if (!isForward) {
      jobs.reverse();
    }

    const last = isForward ? jobs.at(-1) : jobs[0];

    return {
      jobs,
      cursor: last ? encodeCursor(last, sort) : null,
      hasNextPage: isForward ? hasMore : hasStart,
      hasPreviousPage: isForward ? hasStart : hasMore,
    };
  }
}
