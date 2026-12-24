import type { Document, Filter } from "mongodb";

import { isValidJobStatus } from "@/jobs";
import type { JobCursorFilter, JobSelector, JobStatusType } from "@/jobs";
import { InvalidJobQueryError } from "@/shared";

const isRecord = (value: unknown): value is { readonly name?: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isNonEmptyName = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0;

/** An empty name must fail, because without a name the filter matches the jobs of every name. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Callers without types can pass any value, and a wrong filter must fail instead of matching every job.
export const parseJobNameFilter = (filter: unknown): string | undefined => {
  if (!isRecord(filter)) {
    throw new InvalidJobQueryError("Job filter must be an object");
  }

  const { name } = filter;

  if (name !== undefined && !isNonEmptyName(name)) {
    throw new InvalidJobQueryError("Job name filter must be a non-empty string");
  }

  return name;
};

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

interface SelectorQuery extends Partial<Record<(typeof DATE_FIELDS)[number], DateRange>> {
  name?: string;
  status?: ReturnType<typeof statusCondition>;
}

const FILTER_KEYS = {
  name: true,
  status: true,
  createdBefore: true,
  createdAfter: true,
  createdAtFrom: true,
  createdAtTo: true,
  updatedAtFrom: true,
  updatedAtTo: true,
  nextRunAtFrom: true,
  nextRunAtTo: true,
} as const satisfies Record<keyof (JobSelector & JobCursorFilter), true>;

/**
 * Build the MongoDB filter for a selector or for the filter of a listing.
 *
 * An unknown key must fail, because `deleteJobs({ olderThan })` would otherwise delete every job.
 */
export const buildSelectorQuery = (filter: JobSelector & JobCursorFilter): Filter<Document> => {
  const query: SelectorQuery = {};
  const name = parseJobNameFilter(filter);
  const unknownKey = Object.keys(filter).find((key) => !Object.hasOwn(FILTER_KEYS, key));

  if (unknownKey !== undefined) {
    throw new InvalidJobQueryError(`Unknown job filter "${unknownKey}"`);
  }

  if (name !== undefined) {
    query.name = name;
  }

  if (filter.status !== undefined) {
    query.status = statusCondition(filter.status);
  }

  // A range without a date matches no job, so `{ createdBefore: undefined }` cannot select them all.
  if ("createdBefore" in filter || "createdAfter" in filter) {
    query.createdAt = dateRange([
      { operator: "$lt", option: "createdBefore", date: filter.createdBefore },
      { operator: "$gt", option: "createdAfter", date: filter.createdAfter },
    ]);
  }

  for (const field of DATE_FIELDS) {
    const range = dateRange([
      { operator: "$gte", option: `${field}From`, date: filter[`${field}From`] },
      { operator: "$lte", option: `${field}To`, date: filter[`${field}To`] },
    ]);

    if (Object.keys(range).length > 0) {
      query[field] = { ...query[field], ...range };
    }
  }

  return query;
};
