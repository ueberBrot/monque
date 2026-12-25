import {
  JobListSortByDtoSchema,
  JobListSortDirectionDtoSchema,
  JobStatusDtoSchema,
} from "@monque/management/contract";
import type { JobListQueryDto } from "@monque/management/contract";
import { z } from "zod";

import { parseDashboardDate } from "@/lib/dates";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const FilterTextSchema = z.string().min(1).optional().catch(undefined);

const FilterDateSchema = z
  .string()
  .transform((value) => parseDashboardDate(value)?.toISOString())
  .optional()
  .catch(undefined);

/** Search parameters of the Jobs list. An invalid value falls back to its default. */
const JobsRouteSearchSchema = z.object({
  cursor: z.string().trim().min(1).optional().catch(undefined),
  limit: z
    .int()
    .positive()
    .catch(DEFAULT_LIMIT)
    .transform((limit) => Math.min(limit, MAX_LIMIT)),
  name: FilterTextSchema,
  status: z
    .unknown()
    .optional()
    .transform((value) => {
      const selected = new Set([value].flat());

      return JobStatusDtoSchema.options.filter((status) => selected.has(status));
    }),
  createdAtFrom: FilterDateSchema,
  createdAtTo: FilterDateSchema,
  updatedAtFrom: FilterDateSchema,
  updatedAtTo: FilterDateSchema,
  nextRunAtFrom: FilterDateSchema,
  nextRunAtTo: FilterDateSchema,
  sortBy: JobListSortByDtoSchema.catch("createdAt"),
  sortDirection: JobListSortDirectionDtoSchema.catch("desc"),
});

type JobsRouteSearch = z.output<typeof JobsRouteSearchSchema>;

type JobsRouteSearchInput = {
  readonly [Key in keyof JobsRouteSearch]?: JobsRouteSearch[Key] | undefined;
};

type JobListSortByDto = JobsRouteSearch["sortBy"];

const parseJobsRouteSearch = (search: JobsRouteSearchInput): JobsRouteSearch =>
  JobsRouteSearchSchema.parse(search);

const toJobListQueryInput = (search: JobsRouteSearch): JobListQueryDto => {
  // The router keeps unknown URL parameters in the search, and the API rejects them.
  const { limit, status, ...query } = parseJobsRouteSearch(search);
  const [firstStatus, ...otherStatuses] = status;

  return {
    ...query,
    limit: String(limit),
    status: otherStatuses.length > 0 ? status : firstStatus,
  };
};

const getJobsSearchIdentity = ({ cursor: _cursor, ...filters }: JobsRouteSearch): string =>
  JSON.stringify(filters);

const getNextSort = (
  current: Pick<JobsRouteSearch, "sortBy" | "sortDirection">,
  sortBy: JobListSortByDto,
): Pick<JobsRouteSearch, "sortBy" | "sortDirection"> => {
  if (current.sortBy === sortBy) {
    return { sortBy, sortDirection: current.sortDirection === "asc" ? "desc" : "asc" };
  }

  return { sortBy, sortDirection: sortBy === "identifier" ? "asc" : "desc" };
};

export {
  getJobsSearchIdentity,
  getNextSort,
  type JobListSortByDto,
  type JobsRouteSearch,
  type JobsRouteSearchInput,
  parseJobsRouteSearch,
  toJobListQueryInput,
};
