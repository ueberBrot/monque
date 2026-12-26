import { Long, ObjectId } from "mongodb";
import type { Document, Filter } from "mongodb";

import { JobCursorSortDirection, JobCursorSortField } from "@/jobs";
import type { JobCursorSort } from "@/jobs";
import { InvalidCursorError } from "@/shared";

/** The place of a job in a sorted listing. */
interface CursorPosition {
  readonly id: ObjectId;
  /** Milliseconds of the sorted field. Null for a job without a date and in a listing sorted by ID. */
  readonly date: Long | null;
}

interface CursorPayload {
  readonly id: string;
  readonly by: unknown;
  readonly direction: unknown;
  /** The type name of a value that is not a date, which has no valid cursor. */
  readonly date: string | null;
}

const isCursorPayload = (value: unknown): value is CursorPayload => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const { id, date }: { id?: unknown; date?: unknown } = value;

  return (
    typeof id === "string" && ObjectId.isValid(id) && (date === null || typeof date === "string")
  );
};

const parsePayload = (cursor: string) => {
  try {
    const payload: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf-8"));

    if (!isCursorPayload(payload)) {
      throw new TypeError("The payload must contain a job ID and a sort");
    }

    return { ...payload, date: payload.date === null ? null : Long.fromStringStrict(payload.date) };
  } catch (error) {
    throw new InvalidCursorError("Invalid cursor payload", { cause: error });
  }
};

/**
 * The expression that reads the date for a cursor. MongoDB formats it, because it can store dates that
 * are NaN in JavaScript. For a value of another type, it returns the name of the type.
 */
export const cursorDate = (by: JobCursorSort["by"]) => {
  if (by === JobCursorSortField.IDENTIFIER) {
    return null;
  }

  const field = `$${by}`;

  return {
    $cond: [
      { $eq: [{ $type: field }, "date"] },
      { $toString: { $toLong: field } },
      { $cond: [{ $gt: [field, null] }, { $type: field }, null] },
    ],
  };
};

/** Encode the position of a job as an opaque string that belongs to this sort. */
export const encodeCursor = (
  { _id: id, cursorDate: date }: { readonly _id: ObjectId; readonly cursorDate: string | null },
  { by, direction }: JobCursorSort,
): string => Buffer.from(JSON.stringify({ id, by, direction, date })).toString("base64url");

const decodeCursor = (cursor: string, sort: JobCursorSort): CursorPosition => {
  const { id, by, direction, date } = parsePayload(cursor);

  if (by !== sort.by || direction !== sort.direction) {
    throw new InvalidCursorError("Cursor does not match requested sort");
  }

  return { id: new ObjectId(id), date };
};

/** Select the jobs after a position. Jobs with a null or missing date sort before all dates. */
const selectAfter = (
  { id, date }: CursorPosition,
  by: JobCursorSort["by"],
  operator: "$gt" | "$lt",
): Filter<Document> => {
  const afterId = { _id: { [operator]: id } };

  if (by === JobCursorSortField.IDENTIFIER) {
    return afterId;
  }

  if (date === null) {
    const withDate = operator === "$gt" ? [{ [by]: { $ne: null } }] : [];

    return { $or: [{ [by]: null, ...afterId }, ...withDate] };
  }

  // Unlike a query operator, $lt in an expression also finds the jobs without a date.
  const dates = [`$${by}`, { $toDate: date }];

  return {
    $or: [{ $expr: { [operator]: dates } }, { $expr: { $eq: dates }, ...afterId }],
  };
};

/**
 * The condition and the sort of the query that reads on from a cursor. The ID decides between jobs with
 * the same date.
 *
 * @throws {InvalidCursorError} If the cursor is malformed or belongs to another sort
 */
export const seek = (cursor: string | null, sort: JobCursorSort, isForward: boolean) => {
  const { by } = sort;
  const ascending = (sort.direction === JobCursorSortDirection.ASC) === isForward;
  const [order, operator] = ascending ? ([1, "$gt"] as const) : ([-1, "$lt"] as const);

  const mongoSort = {
    ...(by !== JobCursorSortField.IDENTIFIER && { [by]: order }),
    _id: order,
  };

  return {
    mongoSort,
    after: cursor === null ? null : selectAfter(decodeCursor(cursor, sort), by, operator),
  };
};
