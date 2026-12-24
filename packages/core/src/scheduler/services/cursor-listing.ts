import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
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

import { attempt } from "../effects.js";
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

const decodeCursorPayload = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String.check(Schema.makeFilter((id) => ObjectId.isValid(id))),
      sort: Schema.Struct({
        by: Schema.Literals(Object.values(JobCursorSortField)),
        direction: Schema.Literals(Object.values(JobCursorSortDirection)),
        value: Schema.optionalKey(Schema.DateFromString),
      }),
    }),
  ),
);

/** @throws {InvalidCursorError} If the cursor is malformed */
const decodeCursor = (cursor: string) => {
  if (!/^[FB]/u.test(cursor)) {
    throw new InvalidCursorError("Invalid cursor: it must start with F or B");
  }

  try {
    return decodeCursorPayload(Buffer.from(cursor.slice(1), "base64url").toString("utf-8"));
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
    sortValue: cursorSort.value ?? null,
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
  getJobsWithCursor<T = unknown>(
    options: CursorOptions = {},
  ): Effect.Effect<CursorPage<T>, unknown> {
    return this.queryJobsWithCursor<T>(options, true);
  }
  /** List job metadata using the same cursor as full listings, without reading payloads. */
  getJobSummariesWithCursor(options: CursorOptions = {}): Effect.Effect<JobSummaryPage, unknown> {
    return this.queryJobsWithCursor(options, false).pipe(
      Effect.map((page) => ({
        ...page,
        jobs: page.jobs.map(({ data: _data, ...summary }) => summary),
      })),
    );
  }
  private readonly queryJobsWithCursor = Effect.fnUntraced(function* loadCursorPage<T>(
    this: CursorListing,
    options: CursorOptions,
    includePayload: boolean,
  ): Effect.fn.Return<CursorPage<T>, unknown> {
    const { limit, direction, sort, anchor, query, mongoSort } = yield* attempt(() =>
      prepareCursorQuery(options),
    );

    const docs: WithId<Document>[] = yield* readJobCursor(
      () => {
        const { collection } = this;
        const findJobs = collection.find.bind(collection);

        return findJobs(query, cursorFindOptions(includePayload));
      },
      async (cursor) => {
        const sortCursor = cursor.sort.bind(cursor);

        return await sortCursor(mongoSort)
          .limit(limit + 1)
          .toArray();
      },
    ).pipe(
      Effect.catch(({ cause: error }) => {
        const message =
          error instanceof Error ? error.message : "Unknown error during getJobsWithCursor";

        return Effect.fail(
          new ConnectionError(
            `Failed to query jobs with cursor: ${message}`,
            error instanceof Error ? { cause: error } : undefined,
          ),
        );
      }),
    );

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
  });
}
