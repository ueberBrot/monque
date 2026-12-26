import type { CursorPage, PersistedJob } from "@monque/core";
import * as fc from "fast-check";
import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import { JobCursorPageDtoSchema, JobDtoSchema, JobStatusDtoSchema } from "@/schemas";
import {
  createManagementJob,
  createManagementMonque,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const FIRST_DATE = "0000-01-01T00:00:00.000Z";
const LAST_DATE = "9999-12-31T23:59:59.999Z";

const instants = fc.oneof(
  fc.date({ min: new Date(FIRST_DATE), max: new Date(LAST_DATE), noInvalidDate: true }),
  fc.date({ noInvalidDate: true }),
  fc.constant(new Date(Number.NaN)),
);

const toDateString = (date: Date) => {
  if (date < new Date(FIRST_DATE)) {
    return FIRST_DATE;
  }

  return date <= new Date(LAST_DATE) ? date.toISOString() : LAST_DATE;
};

const counts = fc.nat();

const persistedJobs: fc.Arbitrary<PersistedJob> = fc
  .record(
    {
      name: fc.string(),
      data: fc.option(
        fc.record({ text: fc.string(), count: fc.integer() }, { noNullPrototype: true }),
        { nil: undefined },
      ),
      status: fc.constantFrom(...JobStatusDtoSchema.options),
      nextRunAt: instants,
      createdAt: instants,
      updatedAt: instants,
      failCount: counts,
      priority: fc.maxSafeInteger(),
      failReason: fc.string(),
      lockedAt: fc.option(instants),
      claimedBy: fc.option(fc.string()),
      lastHeartbeat: fc.option(instants),
      heartbeatInterval: counts,
      leaseExpiresAt: instants,
      repeatInterval: fc.string(),
      timezone: fc.string(),
      uniqueKey: fc.string(),
    },
    {
      requiredKeys: ["name", "data", "status", "nextRunAt", "createdAt", "updatedAt", "failCount"],
      noNullPrototype: true,
    },
  )
  .map((job) => ({ ...job, _id: new ObjectId() }));

const createSurface = (job: PersistedJob) => {
  const page: CursorPage = {
    jobs: [job],
    cursor: null,
    hasNextPage: false,
    hasPreviousPage: false,
  };

  return createManagementSurface({
    monque: createManagementMonque({
      getJob: async () => await Promise.resolve(job),
      getJobsWithCursor: async () => await Promise.resolve(page),
      getJobSummariesWithCursor: async () => await Promise.resolve(page),
    }),
  });
};

describe("job DTO", () => {
  it("returns every persisted job as the same DTO, without its payload in a summary", async () => {
    await fc.assert(
      fc.property(persistedJobs, async (job) => {
        const surface = createSurface(job);
        const detail = await handleManagementGet(surface, `/api/v1/jobs/${job._id.toHexString()}`);
        const list = await handleManagementGet(surface, "/api/v1/jobs");
        const summary = await handleManagementGet(surface, "/api/v1/jobs?view=summary");
        const { _id, data, failReason = null, ...metadata } = job;

        const dto = JobDtoSchema.parse({
          priority: 0,
          lockedAt: null,
          claimedBy: null,
          lastHeartbeat: null,
          ...Object.fromEntries(
            Object.entries(metadata).map(([key, value]) => [
              key,
              value instanceof Date ? toDateString(value) : value,
            ]),
          ),
          id: _id.toHexString(),
          payload: data ?? null,
          failureReason: failReason,
        });

        await expect(detail.json()).resolves.toStrictEqual(dto);
        expect(JobCursorPageDtoSchema.parse(await list.json()).jobs).toStrictEqual([dto]);
        expect(JobCursorPageDtoSchema.parse(await summary.json()).jobs).toStrictEqual([
          { ...dto, payload: null },
        ]);
      }),
    );
  });

  it("omits optional fields that MongoDB stores as null", async () => {
    const job = createManagementJob();
    const optionalFields = ["heartbeatInterval", "repeatInterval", "timezone", "uniqueKey"];

    for (const field of optionalFields) {
      Object.defineProperty(job, field, { value: null });
    }

    const response = await handleManagementGet(
      createSurface(job),
      `/api/v1/jobs/${job._id.toHexString()}`,
    );

    const dto = JobDtoSchema.parse(await response.json());
    expect(Object.keys(dto).filter((key) => optionalFields.includes(key))).toStrictEqual([]);
  });

  it.each([null, undefined])(
    "returns the first date for a job whose dates are %s",
    async (value) => {
      const job = createManagementJob();
      const dates = ["nextRunAt", "createdAt", "updatedAt"];

      for (const field of dates) {
        Object.defineProperty(job, field, { value });
      }

      const response = await handleManagementGet(createSurface(job), "/api/v1/jobs");
      const { jobs } = JobCursorPageDtoSchema.parse(await response.json());

      expect(jobs).toMatchObject([Object.fromEntries(dates.map((field) => [field, FIRST_DATE]))]);
    },
  );
});
