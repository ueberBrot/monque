import type { Document, Filter } from "mongodb";

import { isValidJobStatus } from "@/jobs";
import type { JobCursorFilter, JobSelector, JobStatus } from "@/jobs";
import { InvalidJobQueryError, isNonEmptyName } from "@/shared";

import { isDefinition } from "./define-job.js";

const SELECTOR_KEYS = {
  name: true,
  status: true,
  createdBefore: true,
  createdAfter: true,
} as const satisfies Record<keyof JobSelector, true>;

const CURSOR_FILTER_KEYS = {
  name: true,
  status: true,
  createdAtFrom: true,
  createdAtTo: true,
  updatedAtFrom: true,
  updatedAtTo: true,
  nextRunAtFrom: true,
  nextRunAtTo: true,
} as const satisfies Record<keyof JobCursorFilter, true>;

/** Tell whether a value is an object literal, so that all its keys are its own. */
const isPlainObject = (value: unknown): value is { readonly name?: unknown } => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Reflect.getPrototypeOf(value);

  return prototype === null || prototype === Object.prototype;
};

/**
 * Read the name of a filter and reject every key that it does not support.
 *
 * Without this, `deleteJobs({ olderThan })` or an empty name would select the jobs of every name.
 */
const parseFilter = (
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Callers without types can pass any value.
  filter: unknown,
  keys: Readonly<Record<string, true>>,
): string | undefined => {
  if (!isPlainObject(filter)) {
    throw new InvalidJobQueryError("Job filter must be a plain object");
  }

  const unknownKey = Reflect.ownKeys(filter).find((key) => !Object.hasOwn(keys, key));

  if (unknownKey !== undefined) {
    throw new InvalidJobQueryError(`Unknown job filter "${String(unknownKey)}"`);
  }

  const name = isDefinition(filter.name) ? filter.name.name : filter.name;

  if (name !== undefined && !isNonEmptyName(name)) {
    throw new InvalidJobQueryError("Job name filter must be a non-empty string");
  }

  return name;
};

export const parseNameFilter = (filter: Pick<JobSelector, "name">): string | undefined =>
  parseFilter(filter, { name: true });

const statusCondition = (status: JobStatus | JobStatus[]) => {
  if (Array.isArray(status)) {
    const statuses = [...status];

    if (!statuses.every(isValidJobStatus)) {
      throw new InvalidJobQueryError("Job status filter contains an invalid status");
    }

    return { $in: statuses };
  }

  if (!isValidJobStatus(status)) {
    throw new InvalidJobQueryError("Job status filter must be a valid status or status array");
  }

  return status;
};

interface DateLimit {
  readonly operator: string;
  readonly option: string;
  readonly date: Date | undefined;
}

const dateRange = (limits: readonly DateLimit[]): Record<string, Date> => {
  for (const { option, date } of limits) {
    if (date !== undefined && !(date instanceof Date && Number.isFinite(date.getTime()))) {
      throw new InvalidJobQueryError(`${option} must be a valid Date`);
    }
  }

  // A bulk retry sends several commands, and the caller can change its dates in between.
  return Object.fromEntries(
    limits.flatMap(({ operator, date }) => (date ? [[operator, new Date(date)]] : [])),
  );
};

const DATE_FIELDS = ["createdAt", "updatedAt", "nextRunAt"] as const;

/** The conditions that a selector and the filter of a listing share. */
const jobConditions = (
  name: string | undefined,
  status: JobSelector["status"],
): Filter<Document> => {
  const conditions: Filter<Document> = {};

  if (name !== undefined) {
    conditions["name"] = name;
  }

  if (status !== undefined) {
    conditions["status"] = statusCondition(status);
  }

  return conditions;
};

/** Compares names exactly. With the collation of the collection, "mail" could also match "MAIL". */
export const EXACT_NAMES = { collation: { locale: "simple" } } as const;

/** A selector that its caller can no longer change. */
export interface ParsedSelector {
  readonly name: string | undefined;
  /** Without statuses, the selector matches all of them. */
  readonly statuses: readonly JobStatus[] | undefined;
  readonly query: Filter<Document>;
}

/**
 * Read the selector of a bulk action.
 *
 * A key without a value is an error, so `deleteJobs({ name: undefined })` cannot delete every job.
 */
export const parseSelector = (selector: JobSelector): ParsedSelector => {
  const name = parseFilter(selector, SELECTOR_KEYS);

  const { status, createdBefore, createdAfter } = selector;

  const emptyKey = Object.entries({ name, status, createdBefore, createdAfter }).find(
    ([key, value]) => key in selector && value === undefined,
  )?.[0];

  if (emptyKey !== undefined) {
    throw new InvalidJobQueryError(`Job filter "${emptyKey}" has no value`);
  }

  const query = jobConditions(name, status);

  const createdAt = dateRange([
    { operator: "$lt", option: "createdBefore", date: createdBefore },
    { operator: "$gt", option: "createdAfter", date: createdAfter },
  ]);

  return {
    name,
    statuses: status === undefined ? undefined : [status].flat(),
    query: Object.keys(createdAt).length > 0 ? { ...query, createdAt } : query,
  };
};

export const buildCursorFilterQuery = (filter: JobCursorFilter): Filter<Document> => {
  const query = jobConditions(parseFilter(filter, CURSOR_FILTER_KEYS), filter.status);

  for (const field of DATE_FIELDS) {
    const range = dateRange([
      { operator: "$gte", option: `${field}From`, date: filter[`${field}From`] },
      { operator: "$lte", option: `${field}To`, date: filter[`${field}To`] },
    ]);

    if (Object.keys(range).length > 0) {
      query[field] = range;
    }
  }

  return query;
};
