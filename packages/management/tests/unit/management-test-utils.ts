import type { CursorPage, Job } from "@monque/core";
import { ObjectId } from "mongodb";
import { vi, expect } from "vite-plus/test";

import type { ManagementMonque } from "@/index";

interface CreateManagementMonqueOptions {
  mutations?: boolean;
}

export const createPage = (jobs: Job[] = []): CursorPage => ({
  jobs,
  cursor: null,
  hasNextPage: false,
  hasPreviousPage: false,
});

export const createManagementMonque = function createManagementMonque(
  overrides: Partial<ManagementMonque> = {},
  options: CreateManagementMonqueOptions = {},
): ManagementMonque {
  const mutationStubs: Partial<ManagementMonque> =
    options.mutations === true
      ? {
          cancelJob: vi.fn<NonNullable<ManagementMonque["cancelJob"]>>().mockResolvedValue(null),
          retryJob: vi.fn<NonNullable<ManagementMonque["retryJob"]>>().mockResolvedValue(null),
          rescheduleJob: vi
            .fn<NonNullable<ManagementMonque["rescheduleJob"]>>()
            .mockResolvedValue(null),
          deleteJob: vi.fn<NonNullable<ManagementMonque["deleteJob"]>>().mockResolvedValue(false),
          cancelJobs: vi
            .fn<NonNullable<ManagementMonque["cancelJobs"]>>()
            .mockResolvedValue({ count: 0, errors: [] }),
          retryJobs: vi
            .fn<NonNullable<ManagementMonque["retryJobs"]>>()
            .mockResolvedValue({ count: 0, errors: [] }),
          deleteJobs: vi
            .fn<NonNullable<ManagementMonque["deleteJobs"]>>()
            .mockResolvedValue({ count: 0, errors: [] }),
        }
      : {};

  return {
    isRunning: () => true,
    getQueueViewSummaries: vi.fn<ManagementMonque["getQueueViewSummaries"]>().mockResolvedValue([]),
    listJobs: vi.fn<ManagementMonque["listJobs"]>().mockResolvedValue(createPage()),
    listJobSummaries: vi.fn<ManagementMonque["listJobSummaries"]>().mockResolvedValue(createPage()),
    getJob: vi.fn<ManagementMonque["getJob"]>().mockResolvedValue(null),
    getQueueStats: vi.fn<ManagementMonque["getQueueStats"]>().mockResolvedValue({
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      total: 0,
    }),
    ...mutationStubs,
    ...overrides,
  };
};

export const createManagementJob = function createManagementJob(overrides: Partial<Job> = {}): Job {
  return {
    _id: new ObjectId(),
    name: "send-email",
    data: { to: "person@example.test" },
    status: "pending",
    nextRunAt: new Date("2026-01-01T00:00:00.000Z"),
    failCount: 0,
    priority: 0,
    createdAt: new Date("2025-12-31T23:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:01:00.000Z"),
    ...overrides,
  };
};

export const getManagementJobById = function getManagementJobById(
  job: Job,
): ManagementMonque["getJob"] {
  return async (id) => await Promise.resolve(job._id.equals(id) ? job : null);
};

export const expectJsonResponse = async function expectJsonResponse(
  response: Response,
  status: number,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Assertion helpers accept arbitrary expected values, including asymmetric Vitest matchers.
  expectedBody: unknown,
): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.json()).toStrictEqual(expectedBody);
};

/** A handler for each type of context. */
type AnyManagementHandler = (
  request: Request,
  options: { context: never },
) => Promise<Response | undefined>;

const handleManagementRequest = async function handleManagementRequest(
  handle: AnyManagementHandler,
  path: string,
  options: { method: string; body?: unknown; context?: unknown },
): Promise<Response> {
  const init: RequestInit = { method: options.method };

  if (options.body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(options.body);
  }

  const response = await handle(new Request(`https://management.example${path}`, init), {
    // SAFETY: Each test passes the context that the hooks of its handler expect.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The helper accepts handlers with different contexts.
    context: options.context as never,
  });

  if (!response) {
    throw new Error(`Expected a route for ${path}`);
  }

  return response;
};

export const handleManagementGet = async function handleManagementGet(
  handle: AnyManagementHandler,
  path: string,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- An application can use any value as the context.
  context?: unknown,
): Promise<Response> {
  return await handleManagementRequest(handle, path, { method: "GET", context });
};

export const handleManagementPost = async function handleManagementPost(
  handle: AnyManagementHandler,
  path: string,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- HTTP fixtures deliberately include malformed request values to exercise validation.
  body?: unknown,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- An application can use any value as the context.
  context?: unknown,
): Promise<Response> {
  return await handleManagementRequest(handle, path, { method: "POST", body, context });
};

export const handleManagementDelete = async function handleManagementDelete(
  handle: AnyManagementHandler,
  path: string,
): Promise<Response> {
  return await handleManagementRequest(handle, path, { method: "DELETE" });
};
