import { JobCursorSortDirection, JobCursorSortField } from "@monque/core";
import type { CursorOptions, JobCursorFilter, JobSelector } from "@monque/core";
import { ORPCError } from "@orpc/server";
import { ObjectId } from "mongodb";

import type { JobListQueryDto, JobSelectorDto } from "../schemas/index.js";

const JOB_LIST_DATE_FILTER_KEYS = [
  "createdAtFrom",
  "createdAtTo",
  "updatedAtFrom",
  "updatedAtTo",
  "nextRunAtFrom",
  "nextRunAtTo",
] as const;

const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });

/** Returns the 24 lowercase hexadecimal digits of a job ID. */
export const parseJobId = function parseJobId(value: string): string {
  if (!ObjectId.isValid(value)) {
    throw badRequest("Invalid job id");
  }

  return new ObjectId(value).toHexString();
};

export const toJobCursorOptions = function toJobCursorOptions(
  query: JobListQueryDto,
): CursorOptions {
  const limit = Number(query.limit ?? 50);

  if (!Number.isInteger(limit) || limit < 1) {
    throw badRequest("Invalid limit");
  }

  const filter: JobCursorFilter = {};

  if (query.name !== undefined) {
    filter.name = query.name;
  }

  if (query.status !== undefined) {
    filter.status = query.status;
  }

  for (const key of JOB_LIST_DATE_FILTER_KEYS) {
    if (query[key] !== undefined) {
      filter[key] = new Date(query[key]);
    }
  }

  const options: CursorOptions = {
    limit: Math.min(limit, 100),
    sort: {
      by: query.sortBy ?? JobCursorSortField.CREATED_AT,
      direction: query.sortDirection ?? JobCursorSortDirection.DESC,
    },
  };

  if (query.cursor !== undefined) {
    options.cursor = query.cursor;
  }

  if (Object.keys(filter).length > 0) {
    options.filter = filter;
  }

  return options;
};

export const toJobSelector = function toJobSelector(input: JobSelectorDto): JobSelector {
  const selector: JobSelector = {};

  if (input.name !== undefined) {
    selector.name = input.name;
  }

  if (input.status !== undefined) {
    selector.status = input.status;
  }

  if (input.createdBefore !== undefined) {
    selector.createdBefore = new Date(input.createdBefore);
  }

  if (input.createdAfter !== undefined) {
    selector.createdAfter = new Date(input.createdAfter);
  }

  return selector;
};
