import type { Monque } from "@monque/core";
import { fromAny } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { MonqueService } from "@/services";

type SchedulerMethod = Exclude<keyof MonqueService & keyof Monque, "getJob">;

type SchedulerCall = { [M in SchedulerMethod]: [M, ...Parameters<MonqueService[M]>] };

const id = new ObjectId();
const page = { limit: 20, filter: { name: "mail" } };
const filter = { name: "mail", status: "failed" } as const;

const calls: SchedulerCall = {
  enqueue: ["enqueue", "mail", { to: "a" }, { runAt: new Date(0), uniqueKey: "a" }],
  enqueueMany: ["enqueueMany", [{ name: "mail", data: 1, priority: 5 }], {}],
  now: ["now", "mail", { to: "a" }, { priority: 5 }],
  schedule: ["schedule", "0 9 * * *", "mail", { to: "a" }, { timezone: "Europe/Berlin" }],
  cancelJob: ["cancelJob", id.toHexString()],
  retryJob: ["retryJob", id.toHexString()],
  rescheduleJob: ["rescheduleJob", id.toHexString(), new Date(0)],
  setJobPriority: ["setJobPriority", id.toHexString(), -5],
  deleteJob: ["deleteJob", id.toHexString()],
  cancelJobs: ["cancelJobs", filter],
  retryJobs: ["retryJobs", filter],
  deleteJobs: ["deleteJobs", filter],
  getJobsWithCursor: ["getJobsWithCursor", page],
  getJobSummariesWithCursor: ["getJobSummariesWithCursor", page],
  getQueueStats: ["getQueueStats", { name: "mail" }],
  getQueueViewSummaries: ["getQueueViewSummaries", { name: "mail" }],
  isPaused: ["isPaused", "mail"],
  getProcessingState: ["getProcessingState", "mail"],
  isHealthy: ["isHealthy"],
  pause: ["pause", "mail"],
  resume: ["resume", "mail"],
};

describe(MonqueService, () => {
  let service: MonqueService;

  beforeEach(() => {
    service = new MonqueService();
  });

  it("reports a module that is not initialized", () => {
    expect(() => service.monque).toThrow(
      "MonqueService is not initialized. Ensure MonqueModule is imported and enabled.",
    );
  });

  it.each(Object.values(calls))("%s forwards its arguments", async (method, ...args) => {
    const result = {};
    const schedulerMethod = vi.fn<() => object>().mockReturnValue(result);
    service._setMonque(fromAny({ [method]: schedulerMethod }));

    const methods = fromAny<
      Record<SchedulerMethod, (...input: typeof args) => object | Promise<object>>,
      unknown
    >(service);

    const received = await methods[method](...args);

    expect(schedulerMethod.mock.calls).toStrictEqual([args]);
    expect(received).toBe(method === "pause" || method === "resume" ? undefined : result);
  });

  it.each([id, id.toHexString()])("getJob finds the job with the ID %j", async (jobId) => {
    const job = {};
    const getJob = vi.fn<(jobId: ObjectId) => Promise<object>>().mockResolvedValue(job);
    service._setMonque(fromAny({ getJob }));

    await expect(service.getJob(jobId)).resolves.toBe(job);
    expect(getJob.mock.calls).toStrictEqual([[id]]);
  });

  it("getJob rejects an invalid ID", async () => {
    await expect(service.getJob("invalid-hex-string")).rejects.toThrow(
      "Invalid job ID format: invalid-hex-string",
    );
  });
});
