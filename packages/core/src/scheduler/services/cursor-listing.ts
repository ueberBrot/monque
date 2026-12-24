import { ObjectId } from "mongodb";
import type { Collection, Document, Filter, FindOptions, WithId } from "mongodb";

import {
  documentToPersistedJob,
  CursorDirection,
  JobCursorSortDirection,
  JobCursorSortField,
} from "@/jobs";
import type {
  CursorDirectionType,
  CursorOptions,
  CursorPage,
  JobCursorSort,
  JobSummaryPage,
  PersistedJob,
} from "@/jobs";
import { ConnectionError, InvalidCursorError } from "@/shared";

import { buildSelectorQuery, resolveQueryLimit } from "../helpers.js";
import { readJobCursor } from "./read-job-cursor.js";

type MongoSortDirection = 1 | -1;

const getTraversalDirection = (
  sort: JobCursorSort,
  direction: CursorDirectionType,
): MongoSortDirection => {
  const isAscending = sort.direction === JobCursorSortDirection.ASC;
  const isForward = direction === CursorDirection.FORWARD;

  return isAscending === isForward ? 1 : -1;
};

const applyCursorConstraint = (
  query: Filter<Document>,
  sort: JobCursorSort,
  traversalDirection: MongoSortDirection,
  anchorId: ObjectId | null,
  anchorSortValue: Date | null,
): void => {
  if (anchorId === null) {
    return;
  }

  const operator = traversalDirection === 1 ? "$gt" : "$lt";

  if (sort.by === JobCursorSortField.IDENTIFIER) {
    query._id = { [operator]: anchorId };

    return;
  }

  if (anchorSortValue === null) {
    throw new InvalidCursorError("Cursor does not match requested sort");
  }

  query.$or = [
    { [sort.by]: { [operator]: anchorSortValue } },
    { [sort.by]: anchorSortValue, _id: { [operator]: anchorId } },
  ];
};

const DEFAULT_CURSOR_SORT: JobCursorSort = {
  by: JobCursorSortField.IDENTIFIER,
  direction: JobCursorSortDirection.ASC,
};

/**
 * Encode the position after a job as an opaque cursor.
 *
 * The cursor is `F` or `B` for the direction, followed by base64url JSON with the
 * job's ID, the sort and, for a date sort, the job's value in the sorted field.
 */
const encodeCursor = <T>(
  job: PersistedJob<T>,
  direction: CursorDirectionType,
  sort: JobCursorSort,
): string => {
  const value = sort.by === JobCursorSortField.IDENTIFIER ? undefined : job[sort.by].toISOString();

  const payload = JSON.stringify({
    id: job._id.toHexString(),
    sort: { by: sort.by, direction: sort.direction, value },
  });

  const prefix = direction === CursorDirection.FORWARD ? "F" : "B";

  return prefix + Buffer.from(payload, "utf-8").toString("base64url");
};

const createPageCursor = <T>(
  jobs: PersistedJob<T>[],
  direction: CursorDirectionType,
  sort: JobCursorSort,
): string | null => {
  const lastJob = direction === CursorDirection.BACKWARD ? jobs[0] : jobs.at(-1);

  return lastJob ? encodeCursor(lastJob, direction, sort) : null;
};

interface CursorAnchor {
  id: ObjectId | null;
  sortValue: Date | null;
}

interface CursorPayload {
  id: string;
  sort: JobCursorSort & { value?: string };
}

const isOneOf = <T extends string>(allowed: readonly T[], value: unknown): value is T =>
  allowed.some((candidate) => candidate === value);

const isDateString = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const isCursorSort = (sort: unknown): sort is CursorPayload["sort"] => {
  if (!isObject(sort) || !("by" in sort) || !("direction" in sort)) {
    return false;
  }

  const hasValidValue = !("value" in sort) || isDateString(sort.value);

  return (
    hasValidValue &&
    isOneOf(Object.values(JobCursorSortField), sort.by) &&
    isOneOf(Object.values(JobCursorSortDirection), sort.direction)
  );
};

const isCursorPayload = (payload: unknown): payload is CursorPayload => {
  if (!isObject(payload) || !("id" in payload) || !("sort" in payload)) {
    return false;
  }

  return (
    typeof payload.id === "string" && ObjectId.isValid(payload.id) && isCursorSort(payload.sort)
  );
};

/** @throws {InvalidCursorError} If the cursor is malformed */
const decodeCursor = (cursor: string): CursorPayload => {
  if (!/^[FB]/u.test(cursor)) {
    throw new InvalidCursorError("Invalid cursor: it must start with F or B");
  }

  try {
    const payload: unknown = JSON.parse(
      Buffer.from(cursor.slice(1), "base64url").toString("utf-8"),
    );

    if (!isCursorPayload(payload)) {
      throw new TypeError("The payload must contain a job ID and a sort");
    }

    return payload;
  } catch (error) {
    throw new InvalidCursorError("Invalid cursor payload", { cause: error });
  }
};

const decodeCursorAnchor = (cursor: string | undefined, sort: JobCursorSort): CursorAnchor => {
  if (cursor === undefined || !cursor) {
    return { id: null, sortValue: null };
  }

  const { id, sort: cursorSort } = decodeCursor(cursor);

  if (cursorSort.by !== sort.by || cursorSort.direction !== sort.direction) {
    throw new InvalidCursorError("Cursor does not match requested sort");
  }

  return {
    id: new ObjectId(id),
    sortValue: cursorSort.value === undefined ? null : new Date(cursorSort.value),
  };
};

const prepareCursorQuery = (options: CursorOptions) => {
  const limit = resolveQueryLimit(options.limit, 50);
  const direction: CursorDirectionType = options.direction ?? CursorDirection.FORWARD;
  const sort = options.sort ?? DEFAULT_CURSOR_SORT;
  const anchor = decodeCursorAnchor(options.cursor, sort);
  const { filter = {} } = options;
  const query = buildSelectorQuery(filter);
  const traversalDirection = getTraversalDirection(sort, direction);

  const mongoSort =
    sort.by === JobCursorSortField.IDENTIFIER
      ? { _id: traversalDirection }
      : { [sort.by]: traversalDirection, _id: traversalDirection };

  applyCursorConstraint(query, sort, traversalDirection, anchor.id, anchor.sortValue);

  return { limit, direction, sort, anchor, query, mongoSort };
};

const cursorFindOptions = (includePayload: boolean): FindOptions => {
  const options: FindOptions = { maxTimeMS: 30_000 };

  if (!includePayload) {
    options.projection = { data: 0 };
  }

  return options;
};

/**
 * Lists full Jobs and Job summaries through the same cursor interface.
 *
 * Keeps cursor formats, traversal, query planning, payload projection, and page
 * assembly local so callers only supply their listing options.
 *
 * Not part of public API.
 * @internal
 */
export class CursorListing {
  private readonly collection: Collection;
  constructor(collection: Collection) {
    this.collection = collection;
  }
  async getJobsWithCursor<T = unknown>(options: CursorOptions = {}): Promise<CursorPage<T>> {
    return await this.queryJobsWithCursor<T>(options, true);
  }
  /** List job metadata using the same cursor as full listings, without reading payloads. */
  async getJobSummariesWithCursor(options: CursorOptions = {}): Promise<JobSummaryPage> {
    const page = await this.queryJobsWithCursor(options, false);

    return { ...page, jobs: page.jobs.map(({ data: _data, ...summary }) => summary) };
  }
  private async queryJobsWithCursor<T>(
    options: CursorOptions,
    includePayload: boolean,
  ): Promise<CursorPage<T>> {
    const { limit, direction, sort, anchor, query, mongoSort } = prepareCursorQuery(options);
    let docs: WithId<Document>[];

    try {
      const { collection } = this;
      const findJobs = collection.find.bind(collection);
      const cursor = findJobs(query, cursorFindOptions(includePayload));

      docs = await readJobCursor(cursor, async (jobs) => {
        const sortJobs = jobs.sort.bind(jobs);

        return await sortJobs(mongoSort)
          .limit(limit + 1)
          .toArray();
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error during getJobsWithCursor";

      throw new ConnectionError(
        `Failed to query jobs with cursor: ${message}`,
        error instanceof Error ? { cause: error } : undefined,
      );
    }

    const hasMore = docs.length > limit;

    if (hasMore) {
      docs.pop();
    }

    if (direction === CursorDirection.BACKWARD) {
      docs.reverse();
    }

    const jobs = docs.map((doc) => documentToPersistedJob<T>(doc));

    return {
      jobs,
      cursor: createPageCursor(jobs, direction, sort),
      hasNextPage: direction === CursorDirection.FORWARD ? hasMore : anchor.id !== null,
      hasPreviousPage: direction === CursorDirection.FORWARD ? anchor.id !== null : hasMore,
    };
  }
}
