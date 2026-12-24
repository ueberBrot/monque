import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_MAX_BACKOFF_DELAY, InvalidJobIdentifierError } from "@/shared";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";

describe("worker admission", () => {
  it("keeps running jobs and pauses when a worker is replaced", () => {
    const { admission, options } = createMockContext();
    options.instanceConcurrency = 1;
    admission.register("work", () => {}, { concurrency: 2 });

    const finish = admission.beginExecution(
      "work",
      JobFactoryHelpers.processing({ claimId: "running" }),
    );

    const before = admission.workerSummaries("work").get("work");
    admission.pause("work");
    admission.register("work", () => {}, { replace: true, concurrency: 3 });
    admission.register("later", () => {});
    expect({
      before,
      after: admission.workerSummaries("work").get("work"),
      claimIds: admission.activeClaimIds(),
      slots: admission.availableSlots("later"),
    }).toMatchObject({
      before: { concurrency: 2, activeCount: 1, paused: false },
      after: { concurrency: 3, activeCount: 1, paused: true },
      claimIds: ["running"],
      slots: 0,
    });
    finish();
    expect({
      observations: [...admission.workerSummaries()],
      slots: admission.availableSlots("later"),
    }).toMatchObject({
      observations: [
        ["work", { activeCount: 0 }],
        ["later", { activeCount: 0 }],
      ],
      slots: 1,
    });
  });
  it("lists a claim once from the moment it is sent until its job ends", () => {
    const { admission } = createMockContext();
    admission.register("work", () => {});
    const release = admission.holdClaim("claim");

    const finish = admission.beginExecution(
      "work",
      JobFactoryHelpers.processing({ claimId: "claim" }),
    );

    expect(admission.activeClaimIds()).toStrictEqual(["claim"]);
    release();
    expect(admission.activeClaimIds()).toStrictEqual(["claim"]);
    finish();
    expect(admission.activeClaimIds()).toStrictEqual([]);
  });
  it("starts after the last served name only with a limit for the instance", () => {
    const { admission, options } = createMockContext();

    for (const name of ["first", "second", "third"]) {
      admission.register(name, () => {});
    }

    admission.noteClaim("second");
    expect(admission.orderedNames()).toStrictEqual(["first", "second", "third"]);
    options.instanceConcurrency = 1;
    expect(admission.orderedNames()).toStrictEqual(["third", "first", "second"]);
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
