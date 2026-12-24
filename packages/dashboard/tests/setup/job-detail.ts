import type { JobDto } from "@monque/management/contract";

export const createJobDetail = (overrides: Partial<JobDto> = {}): JobDto => ({
  id: "job-123",
  name: "send-email",
  status: "pending",
  priority: 0,
  payload: { recipient: "person@example.test" },
  nextRunAt: "2026-06-03T12:00:00.000Z",
  lockedAt: null,
  claimedBy: null,
  lastHeartbeat: null,
  failCount: 0,
  failureReason: null,
  uniqueKey: "send-email:person@example.test",
  createdAt: "2026-06-03T11:45:00.000Z",
  updatedAt: "2026-06-03T11:55:00.000Z",
  ...overrides,
});
