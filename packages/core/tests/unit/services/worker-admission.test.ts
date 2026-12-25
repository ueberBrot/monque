import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_MAX_BACKOFF_DELAY, InvalidJobIdentifierError } from "@/shared";
import { createMockContext } from "@tests/factories";
import { requireValue } from "@tests/setup/require-value.js";

describe("worker admission", () => {
  it("keeps occupied slots and pauses when a worker is replaced", () => {
    const { admission, options } = createMockContext();
    options.instanceConcurrency = 2;
    admission.register("work", () => {}, { concurrency: 2 });
    const [running, claiming] = admission.occupy("work", 2);

    if (!running || !claiming) {
      throw new Error("Expected two slots");
    }

    running.running = true;
    const before = admission.workerSummaries("work").get("work");
    admission.pause("work");
    admission.register("work", () => {}, { replace: true, concurrency: 3 });
    admission.register("later", () => {});
    expect({
      before,
      after: admission.workerSummaries("work").get("work"),
      claimIds: admission.activeClaimIds(),
      slots: admission.freeSlots("later"),
    }).toMatchObject({
      before: { concurrency: 2, activeCount: 1, paused: false },
      after: { concurrency: 3, activeCount: 1, paused: true },
      claimIds: [running.claimId, claiming.claimId],
      slots: 0,
    });
    admission.release(running);
    expect({
      claimIds: admission.activeClaimIds(),
      slots: ["work", "later", "unknown"].map((name) => admission.freeSlots(name)),
    }).toStrictEqual({ claimIds: [claiming.claimId], slots: [1, 1, 0] });
    admission.release(claiming);
    expect(admission.activeClaimIds()).toStrictEqual([]);
  });
  it("starts no more jobs than a replacement allows", () => {
    const { admission } = createMockContext();
    admission.register("work", () => {}, { concurrency: 2 });
    const slot = requireValue(admission.occupy("work", 2)[0]);
    admission.register("work", () => {}, { replace: true, concurrency: 1 });
    expect(admission.freeSlots("work")).toBe(0);
    expect(admission.canRunAnother("work")).toBe(true);
    slot.running = true;
    expect(admission.canRunAnother("work")).toBe(false);
  });
  it("resumes an instance without its paused workers", () => {
    const { admission } = createMockContext();
    admission.pause();
    admission.pause("work");
    admission.resume();
    expect(admission.processingState("work")).toMatchObject({
      paused: true,
      globallyPaused: false,
    });
    expect(admission.isPaused("other")).toBe(false);
    admission.resume("work");
    expect(admission.isPaused("work")).toBe(false);
  });
  it("rejects an invalid worker name", () => {
    const { admission } = createMockContext();

    for (const use of [
      () => {
        admission.register("bad name", () => {});
      },
      () => {
        admission.pause("bad name");
      },
      () => {
        admission.resume("bad name");
      },
      () => admission.isPaused("bad name"),
    ]) {
      expect(use).toThrow(InvalidJobIdentifierError);
    }
  });
  it("reports the default limit for the retry delay", () => {
    const { admission } = createMockContext();
    admission.register("work", () => {});

    expect(admission.workerSummaries("work").get("work")).toMatchObject({
      maxBackoffDelay: DEFAULT_MAX_BACKOFF_DELAY,
    });
  });
});
