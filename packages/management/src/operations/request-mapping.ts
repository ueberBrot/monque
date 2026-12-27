import { ORPCError } from "@orpc/server";
import { ObjectId } from "mongodb";

import { presentValues } from "../present-values.js";
import type { JobListQueryDto, JobSelectorDto } from "../schemas/index.js";
import type { ManagementCursorOptions, ManagementJobSelector } from "./types.js";

const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });

/** Returns the 24 lowercase hexadecimal digits of a job ID. */
export const parseJobId = function parseJobId(value: string): string {
  if (!ObjectId.isValid(value)) {
    throw badRequest("Invalid job id");
  }

  return new ObjectId(value).toHexString();
};

const toDate = (value: string | undefined) => (value === undefined ? undefined : new Date(value));

export const toJobCursorOptions = (query: JobListQueryDto): ManagementCursorOptions => {
  const limit = Number(query.limit ?? 50);

  if (!Number.isInteger(limit) || limit < 1) {
    throw badRequest("Invalid limit");
  }

  return {
    ...presentValues({ cursor: query.cursor }),
    limit: Math.min(limit, 100),
    sort: {
      by: query.sortBy ?? "createdAt",
      direction: query.sortDirection ?? "desc",
    },
    filter: presentValues({
      name: query.name,
      status: query.status,
      createdAtFrom: toDate(query.createdAtFrom),
      createdAtTo: toDate(query.createdAtTo),
      updatedAtFrom: toDate(query.updatedAtFrom),
      updatedAtTo: toDate(query.updatedAtTo),
      nextRunAtFrom: toDate(query.nextRunAtFrom),
      nextRunAtTo: toDate(query.nextRunAtTo),
    }),
  };
};

export const toJobSelector = (input: JobSelectorDto): ManagementJobSelector =>
  presentValues({
    name: input.name,
    status: input.status,
    createdBefore: toDate(input.createdBefore),
    createdAfter: toDate(input.createdAfter),
  });
