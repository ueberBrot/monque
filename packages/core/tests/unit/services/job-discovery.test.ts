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
    await expect(discovery.findDue(new Set(["email"]), controller.signal)).resolves.toStrictEqual(
      new Set(),
    );
    expect(ctx.mockCollection.aggregate.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(ctx.emitHistory).toStrictEqual([]);
  });

  it("reads the collation once and from the primary", async () => {
    ctx.mockCollection.options.mockResolvedValue({ collation: { locale: "en" } });
    await expect(discovery.matchesNamesExactly(controller.signal)).resolves.toBe(false);
    await expect(discovery.matchesNamesExactly(controller.signal)).resolves.toBe(false);
    expect(ctx.mockCollection.options).toHaveBeenCalledExactlyOnceWith({
      readPreference: "primary",
    });
  });

  it.each(["answers", "fails"])("repeats a collation read that %s after the abort", async (end) => {
    const read = Promise.withResolvers<{ collation: { locale: string } }>();
    ctx.mockCollection.options.mockReturnValueOnce(read.promise);
    const aborted = discovery.matchesNamesExactly(controller.signal);
    controller.abort();

    if (end === "fails") {
      read.reject(new Error("Connection closed"));
    } else {
      read.resolve({ collation: { locale: "simple" } });
    }

    await expect(aborted).resolves.toBe(false);
    ctx.mockCollection.options.mockResolvedValue({});
    await expect(discovery.matchesNamesExactly(new AbortController().signal)).resolves.toBe(true);
    expect(ctx.mockCollection.options).toHaveBeenCalledTimes(2);
    expect(ctx.emitHistory).toStrictEqual([]);
  });

  it("lets a claim decide about a stored date that does not fit into JavaScript", async () => {
    ctx.mockCollection.aggregate.mockReturnValueOnce(
      fromPartial<JobCursor>({
        toArray: async () =>
          await Promise.resolve([{ worker: "email", nextRunAt: new Date(Number.NaN) }]),
      }),
    );
    const names = new Set(["email"]);
    await expect(discovery.findDue(names, controller.signal)).resolves.toStrictEqual(names);
    expect(ctx.notifyObservedJob).not.toHaveBeenCalled();
  });

  it("ignores jobs that arrive after the abort", async () => {
    ctx.mockCollection.aggregate.mockReturnValueOnce(
      fromPartial<JobCursor>({
        toArray: async () => {
          controller.abort();

          return await Promise.resolve([
            { worker: "email", nextRunAt: new Date(0) },
            { worker: "sms", nextRunAt: new Date(Date.now() + 60_000) },
          ]);
        },
      }),
    );
    await expect(
      discovery.findDue(new Set(["email", "sms"]), controller.signal),
    ).resolves.toStrictEqual(new Set());
    expect(ctx.notifyObservedJob).not.toHaveBeenCalled();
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
      expect(ctx.notifyObservedJob).not.toHaveBeenCalled();
      expect(ctx.emitHistory).toStrictEqual([]);
    },
  );
});
