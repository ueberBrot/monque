import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobDiscovery } from "@/scheduler/services/job-discovery.js";
import { createMockContext } from "@tests/factories";

type JobCursor = ReturnType<ReturnType<typeof createMockContext>["mockCollection"]["aggregate"]>;

describe(JobDiscovery, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let discovery: JobDiscovery;
  let controller: AbortController;
  beforeEach(() => {
    ctx = createMockContext();
    discovery = new JobDiscovery(ctx);
    controller = new AbortController();
  });

  it("finds no names and reports nothing when its read is aborted", async () => {
    const error = new Error("Aborted by the driver");
    ctx.mockCollection.aggregate.mockReturnValueOnce(
      fromPartial<JobCursor>({
        toArray: async () => {
          controller.abort();

          return await Promise.reject(error);
        },
      }),
    );
    await expect(
      discovery.discoverDue(new Set(["email"]), undefined, controller.signal),
    ).resolves.toStrictEqual(new Set());
    expect(ctx.mockCollection.aggregate.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(ctx.emitHistory).toStrictEqual([]);
  });

  it("reads the collation once and from the primary", async () => {
    ctx.mockCollection.options.mockResolvedValue({ collation: { locale: "en" } });
    const names = new Set(["email"]);
    await discovery.discoverDue(names, undefined, controller.signal);
    await discovery.discoverDue(names, undefined, controller.signal);
    expect(ctx.mockCollection.options).toHaveBeenCalledExactlyOnceWith({
      readPreference: "primary",
    });
  });

  it("ignores jobs that arrive after the abort", async () => {
    ctx.mockCollection.aggregate.mockReturnValueOnce(
      fromPartial<JobCursor>({
        toArray: async () => {
          controller.abort();

          return await Promise.resolve([
            { _id: "email", nextRunAt: new Date(0) },
            { _id: "sms", nextRunAt: new Date(Date.now() + 60_000) },
          ]);
        },
      }),
    );
    await expect(
      discovery.discoverDue(new Set(["email", "sms"]), undefined, controller.signal),
    ).resolves.toStrictEqual(new Set());
    expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
  });

  it.each(["result", "error"])(
    "ignores the %s of a next-run read that ends after the abort",
    async (outcome) => {
      const read = Promise.withResolvers<{ nextRunAt: Date }>();

      const findOne = vi
        .mocked(ctx.mockCollection.findOne)
        .mockReturnValueOnce(fromPartial(read.promise));

      const notifying = discovery.notifyNextRun("email", controller.signal);
      controller.abort();

      if (outcome === "result") {
        read.resolve({ nextRunAt: new Date(Date.now() + 60_000) });
      } else {
        read.reject(new Error("Aborted by the driver"));
      }

      await notifying;
      expect(findOne.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
      expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
      expect(ctx.emitHistory).toStrictEqual([]);
    },
  );
});
