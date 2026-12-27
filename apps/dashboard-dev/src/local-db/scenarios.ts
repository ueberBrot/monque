import type { Job, Monque } from "@monque/core";
import { ObjectId } from "mongodb";
import type { WithId } from "mongodb";

type ScenarioName = "mixed" | "pagination" | "mutations" | "dates";

const createJob = (overrides: Partial<Job> = {}): WithId<Job> => ({
  name: "email",
  data: { source: "dashboard-scenario" },
  status: "pending",
  createdAt: new Date("2026-06-01T10:00:00Z"),
  updatedAt: new Date("2026-06-01T10:00:00Z"),
  nextRunAt: new Date("2035-06-01T10:00:00Z"),
  failCount: 0,
  priority: 0,
  ...overrides,
  _id: new ObjectId(),
});

/** Only the IDs and the claims of processing jobs change between calls. */
const createScenario = (name: ScenarioName): WithId<Job>[] => {
  if (name === "pagination") {
    return Array.from({ length: 125 }, (_, index) => createJob({ data: { index } }));
  }

  if (name === "mutations") {
    return Array.from({ length: 12 }, (_, index) =>
      createJob({
        status: index < 6 ? "failed" : "pending",
        failCount: index < 6 ? 2 : 0,
        data: { index },
      }),
    );
  }

  if (name === "dates") {
    return [0, 1, 2, 3, 4].map((index) => {
      const date = new Date(Date.UTC(2026, 5, 1, 10, index));

      return createJob({ createdAt: date, updatedAt: date, nextRunAt: date, data: { index } });
    });
  }

  const names = ["email", "fails", "archived-queue"];
  const statuses = ["pending", "processing", "completed", "failed", "cancelled"] as const;

  return names.flatMap((queue) =>
    statuses.flatMap((status) =>
      [0, 1, 2].map((index) => {
        const overrides: Partial<Job> = {
          status,
          name: queue,
          failCount: status === "failed" ? index + 1 : 0,
          data: {},
        };

        if (status === "failed") {
          overrides.failReason = `Seeded failure ${index}`;
        }

        if (status === "processing") {
          Object.assign(overrides, {
            claimedBy: "seed-worker",
            lockedAt: new Date(),
            lastHeartbeat: new Date(),
            heartbeatInterval: 30_000,
            // Keeps the seeded jobs in processing for a day.
            leaseExpiresAt: new Date(Date.now() + 86_400_000),
          });
        }

        if (index === 1) {
          overrides.data = { nested: { values: [null, true, 42, "Unicode: café 日本語"] } };
        }

        if (index === 2) {
          Object.assign(overrides, {
            data: { text: "payload-".repeat(200) },
            repeatInterval: "*/5 * * * *",
            timezone: "Europe/Berlin",
            uniqueKey: `${queue}-${status}-recurring`,
          });
        }

        return createJob(overrides);
      }),
    ),
  );
};

const registerScenarioWorkers = (monque: Monque): void => {
  monque.register("email", async () => {
    await Promise.resolve();
  });
  monque.register("fails", () => {
    throw new Error("intentional e2e worker failure");
  });
};

export { createJob, createScenario, registerScenarioWorkers, type ScenarioName };
