import type { Document, Filter } from "mongodb";

import { isValidJobStatus } from "@/jobs";
import type { JobCursorFilter, JobSelector, JobStatusType } from "@/jobs";
import { InvalidJobQueryError } from "@/shared";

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

const isRecord = (value: unknown): value is { readonly name?: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isNonEmptyName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0;

/** Every key of a filter, also the getters of its class, which `Object.keys()` leaves out. */
const readKeys = (filter: { readonly name?: unknown }): PropertyKey[] => {
  const keys = Reflect.ownKeys(filter);
  let prototype = Reflect.getPrototypeOf(filter);

  // Only `Object.prototype` has no prototype.
  while (prototype && Reflect.getPrototypeOf(prototype)) {
    keys.push(...Reflect.ownKeys(prototype));
    prototype = Reflect.getPrototypeOf(prototype);
  }

  return keys.filter((key) => key !== "constructor");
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
  if (!isRecord(filter)) {
    throw new InvalidJobQueryError("Job filter must be an object");
  }

  const unknownKey = readKeys(filter).find((key) => !Object.hasOwn(keys, key));

  if (unknownKey !== undefined) {
    throw new InvalidJobQueryError(`Unknown job filter "${String(unknownKey)}"`);
  }

  const { name } = filter;

  if (name !== undefined && !isNonEmptyName(name)) {
    throw new InvalidJobQueryError("Job name filter must be a non-empty string");
  }

  return name;
};

export const parseNameFilter = (filter: Pick<JobSelector, "name">): string | undefined =>
  parseFilter(filter, { name: true });

const statusCondition = (status: JobStatusType | JobStatusType[]) => {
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

type DateRange = Record<string, Date>;

interface DateLimit {
  readonly operator: string;
  readonly option: string;
  readonly date: Date | undefined;
}

const dateRange = (limits: readonly DateLimit[]): DateRange => {
  for (const { option, date } of limits) {
    if (date !== undefined && !(date instanceof Date && Number.isFinite(date.getTime()))) {
      throw new InvalidJobQueryError(`${option} must be a valid Date`);
    }
  }

  return Object.fromEntries(
    limits.flatMap(({ operator, date }) => (date ? [[operator, date]] : [])),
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

/**
 * Build the MongoDB filter of a bulk action.
 *
 * A key without a value is an error, so `deleteJobs({ name: undefined })` cannot delete every job.
 */
export const buildSelectorQuery = (selector: JobSelector): Filter<Document> => {
  parseFilter(selector, SELECTOR_KEYS);

  const { name, status, createdBefore, createdAfter } = selector;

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

  return Object.keys(createdAt).length > 0 ? { ...query, createdAt } : query;
};

/** Build the MongoDB filter of a listing. */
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
