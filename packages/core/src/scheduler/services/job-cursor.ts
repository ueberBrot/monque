import { ObjectId } from "mongodb";

import { JobCursorSortField } from "@/jobs";
import type { JobCursorSort, PersistedJob } from "@/jobs";
import { InvalidCursorError } from "@/shared";

/** The place of a job in a sorted listing. */
export interface CursorPosition {
  readonly id: ObjectId;
  /** Of the sorted field. Null in a listing sorted by ID. */
  readonly date: Date | null;
}

interface CursorPayload {
  readonly id: string;
  readonly by: unknown;
  readonly direction: unknown;
  readonly date: string | null;
}

const isDate = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

const isCursorPayload = (value: unknown): value is CursorPayload => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const { id, by, date }: { id?: unknown; by?: unknown; date?: unknown } = value;

  return (
    typeof id === "string" &&
    ObjectId.isValid(id) &&
    (by === JobCursorSortField.IDENTIFIER ? date === null : isDate(date))
  );
};

const parsePayload = (cursor: string): CursorPayload => {
  try {
    const payload: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf-8"));

    if (!isCursorPayload(payload)) {
      throw new TypeError("The payload must contain a job ID and a sort");
    }

    return payload;
  } catch (error) {
    throw new InvalidCursorError("Invalid cursor payload", { cause: error });
  }
};

/** Encode the position of a job as an opaque string that belongs to this sort. */
export const encodeCursor = (
  job: Pick<PersistedJob, "_id" | "createdAt" | "updatedAt" | "nextRunAt">,
  { by, direction }: JobCursorSort,
): string => {
  const date = by === JobCursorSortField.IDENTIFIER ? null : job[by];

  return Buffer.from(JSON.stringify({ id: job._id, by, direction, date })).toString("base64url");
};

/** @throws {InvalidCursorError} If the cursor is malformed or belongs to another sort */
export const decodeCursor = (cursor: string, sort: JobCursorSort): CursorPosition => {
  const { id, by, direction, date } = parsePayload(cursor);

  if (by !== sort.by || direction !== sort.direction) {
    throw new InvalidCursorError("Cursor does not match requested sort");
  }

  return { id: new ObjectId(id), date: date === null ? null : new Date(date) };
};
