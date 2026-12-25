import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementAction, ManagementMonque, ManagementOptions } from "@/index";
import { CapabilitiesDtoSchema } from "@/schemas";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  getManagementJobById,
  handleManagementDelete,
  handleManagementGet,
  handleManagementPost,
} from "@tests/unit/management-test-utils";

const job = createManagementJob({ _id: new ObjectId("507f1f77bcf86cd799439011") });
const id = job._id.toHexString();
const nextRunAt = "2027-01-01T00:00:00.000Z";
const selected = "/jobs/actions/selected";
const ids = [id];
const instanceId = "local";

interface ActionRoute {
  readonly route: string;
  readonly action: Exclude<ManagementAction, "read">;
  /** Scheduler method that makes the action available. */
  readonly method: keyof ManagementMonque;
  readonly path: string;
  readonly body?: object;
  /** Scheduler method that runs, when it is not `method`. */
  readonly runs?: keyof ManagementMonque;
}

const routes: readonly ActionRoute[] = [
  { route: "cancel", action: "cancel", method: "cancelJob", path: `/jobs/${id}/actions/cancel` },
  { route: "retry", action: "retry", method: "retryJob", path: `/jobs/${id}/actions/retry` },
  {
    route: "reschedule",
    action: "reschedule",
    method: "rescheduleJob",
    path: `/jobs/${id}/actions/reschedule`,
    body: { nextRunAt },
  },
  {
    route: "priority",
    action: "setJobPriority",
    method: "setJobPriority",
    path: `/jobs/${id}/actions/priority`,
    body: { priority: 3 },
  },
  { route: "delete", action: "delete", method: "deleteJob", path: `/jobs/${id}` },
  {
    route: "bulk cancel",
    action: "cancelBulk",
    method: "cancelJobs",
    path: "/jobs/actions/cancel",
    body: { name: "mail" },
  },
  {
    route: "bulk retry",
    action: "retryBulk",
    method: "retryJobs",
    path: "/jobs/actions/retry",
    body: { name: "mail" },
  },
  {
    route: "bulk delete",
    action: "deleteBulk",
    method: "deleteJobs",
    path: "/jobs/actions/delete",
    body: { name: "mail" },
  },
  {
    route: "selected cancel",
    action: "cancelBulk",
    method: "cancelJobs",
    runs: "cancelJob",
    path: selected,
    body: { action: "cancel", ids },
  },
  {
    route: "selected retry",
    action: "retryBulk",
    method: "retryJobs",
    runs: "retryJob",
    path: selected,
    body: { action: "retry", ids },
  },
  {
    route: "selected delete",
    action: "deleteBulk",
    method: "deleteJobs",
    runs: "deleteJob",
    path: selected,
    body: { action: "delete", ids },
  },
  {
    route: "selected reschedule",
    action: "reschedule",
    method: "rescheduleJob",
    path: selected,
    body: { action: "reschedule", ids, nextRunAt },
  },
  {
    route: "selected priority",
    action: "setJobPriority",
    method: "setJobPriority",
    path: selected,
    body: { ids, action: "priority", priority: 3 },
  },
  {
    route: "pause",
    action: "pause",
    method: "pause",
    path: "/processing/actions/pause",
    body: { instanceId },
  },
  {
    route: "resume",
    action: "resume",
    method: "resume",
    path: "/processing/actions/resume",
    body: { instanceId },
  },
];

const calls: string[] = [];

const recordCall =
  <T>(method: keyof ManagementMonque, result: T) =>
  async (): Promise<T> => {
    calls.push(method);

    return await Promise.resolve(result);
  };

const createFacade = (missing?: keyof ManagementMonque): ManagementMonque => {
  const bulkResult = { count: 1, errors: [] };

  const facade = createManagementMonque({
    getJob: getManagementJobById(job),
    getProcessingState: () => ({ instanceId, paused: false, globallyPaused: false }),
    cancelJob: recordCall("cancelJob", job),
    retryJob: recordCall("retryJob", job),
    rescheduleJob: recordCall("rescheduleJob", job),
    setJobPriority: recordCall("setJobPriority", job),
    deleteJob: recordCall("deleteJob", true),
    cancelJobs: recordCall("cancelJobs", bulkResult),
    retryJobs: recordCall("retryJobs", bulkResult),
    deleteJobs: recordCall("deleteJobs", bulkResult),
    pause: recordCall("pause", undefined),
    resume: recordCall("resume", undefined),
  });

  return missing === undefined ? facade : { ...facade, [missing]: undefined };
};

describe("action policy", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  describe.each(routes)("$route", ({ action, body, method, path, runs = method }) => {
    const request = async (options: ManagementOptions) => {
      const surface = createManagementSurface(options);
      const capabilities = await handleManagementGet(surface, "/api/v1/capabilities");

      const response = await (action === "delete"
        ? handleManagementDelete(surface, `/api/v1${path}`)
        : handleManagementPost(surface, `/api/v1${path}`, body));

      return { response, capabilities: CapabilitiesDtoSchema.parse(await capabilities.json()) };
    };

    it("runs when the policy allows it", async () => {
      const { capabilities, response } = await request({
        monque: createFacade(),
        authorize: () => true,
      });

      expect(capabilities.actions[action]).toBe(true);
      expect(response.status).toBe(200);
      expect(calls).toStrictEqual([runs]);
    });

    it.each<[string, ManagementOptions, string]>([
      [
        "in read-only mode",
        { monque: createFacade(), readOnly: true },
        "Management surface is read-only",
      ],
      ["without scheduler support", { monque: createFacade(method) }, "Unsupported action"],
      [
        "without authorization",
        { monque: createFacade(), authorize: ({ action: requested }) => requested !== action },
        "Action denied",
      ],
    ])("is unavailable and rejected %s", async (_policy, options, error) => {
      const { capabilities, response } = await request(options);
      expect(capabilities.readOnly).toBe(options.readOnly ?? false);
      expect(capabilities.actions).toMatchObject({ read: true, [action]: false });
      await expectJsonResponse(response, 403, { error });
      expect(calls).toStrictEqual([]);
    });
  });

  it.each([
    [`/jobs/${id}/actions/cancel`, undefined, "Management surface is read-only"],
    ["/jobs/actions/cancel", { name: "mail" }, "Management surface is read-only"],
    [selected, { action: "cancel", ids }, "Unsupported action"],
    ["/processing/actions/pause", { instanceId }, "Unsupported action"],
  ])(
    "rejects %s in read-only mode without support before it reads a job",
    async (path, body, error) => {
      const authorize = vi.fn<() => boolean>(() => true);
      const getJob = vi.fn<ManagementMonque["getJob"]>().mockResolvedValue(null);

      const surface = createManagementSurface({
        monque: createManagementMonque({ getJob }),
        readOnly: true,
        authorize,
      });

      await expectJsonResponse(await handleManagementPost(surface, `/api/v1${path}`, body), 403, {
        error,
      });
      expect(authorize).not.toHaveBeenCalled();
      expect(getJob).not.toHaveBeenCalled();
    },
  );

  it.each(["/jobs", `/jobs/${id}`, "/queue-views", "/jobs/stats", "/processing"])(
    "rejects a read of %s without authorization before it calls the scheduler",
    async (path) => {
      const read = vi.fn<() => Promise<never>>();
      const authorize = vi.fn<NonNullable<ManagementOptions["authorize"]>>(() => false);

      const surface = createManagementSurface({
        monque: {
          isRunning: () => true,
          getJobsWithCursor: read,
          getJobSummariesWithCursor: read,
          getJob: read,
          getQueueViewSummaries: read,
          getQueueStats: read,
          getProcessingState: read,
        },
        authorize,
      });

      const context = { managementContext: { role: "viewer" } };
      await expectJsonResponse(await handleManagementGet(surface, `/api/v1${path}`, context), 403, {
        error: "Read access denied",
      });
      expect(authorize).toHaveBeenCalledExactlyOnceWith({
        action: "read",
        context: { role: "viewer" },
      });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it("reads the read-only option again for each request", async () => {
    const options = { monque: createFacade(), readOnly: false };
    const surface = createManagementSurface(options);
    options.readOnly = true;
    const capabilities = await handleManagementGet(surface, "/api/v1/capabilities");
    await expect(capabilities.json()).resolves.toMatchObject({ readOnly: true });
    await expectJsonResponse(
      await handleManagementPost(surface, `/api/v1/jobs/${id}/actions/cancel`),
      403,
      { error: "Management surface is read-only" },
    );
  });
});
