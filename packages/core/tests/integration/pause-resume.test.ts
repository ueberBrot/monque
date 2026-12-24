import { describe, expect, it } from "vite-plus/test";

import { JobStatus, Monque } from "@/index";
import {
  uniqueCollectionName,
  waitFor,
  waitForStatus,
  useSchedulers,
} from "@test-utils/test-utils";

describe("local pause and resume", () => {
  const suite = useSchedulers("pause-resume");
  it("keeps an individually paused worker pending while other workers run, then resumes it", async () => {
    const monque = new Monque(suite.db, {
      collectionName: uniqueCollectionName("worker-pause"),
      pollInterval: 60_000,
      safetyPollInterval: 60_000,
    });

    suite.track(monque);
    monque.pause("paused");
    monque.pause("paused");
    await monque.initialize();
    monque.register("paused", () => {});
    monque.register("other", () => {});
    const paused = await monque.enqueue("paused", {});
    const other = await monque.enqueue("other", {});
    monque.start();
    await waitForStatus(monque, other._id, JobStatus.COMPLETED);
    await expect(monque.getJob(paused._id)).resolves.toMatchObject({ status: JobStatus.PENDING });
    monque.resume("paused");
    monque.resume("paused");
    await waitForStatus(monque, paused._id, JobStatus.COMPLETED);
    expect(monque.isPaused("paused")).toBe(false);
  });

  it("renews and finishes active work during a global pause while new work waits", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("global-pause"),
      leaseDuration: 5000,
      pollInterval: 20,
      safetyPollInterval: 20,
    });

    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    monque.register("active", async () => {
      started.resolve();
      await release.promise;
    });
    monque.register("next", () => {});
    const active = await monque.enqueue("active", {});
    monque.start();

    try {
      await started.promise;
      monque.pause();
      const next = await monque.enqueue("next", {});
      const claimed = await monque.getJob(active._id);
      const original = claimed?.leaseExpiresAt;
      await waitFor(async () => {
        const current = await monque.getJob(active._id);
        const renewed = current?.leaseExpiresAt;

        return renewed instanceof Date && original instanceof Date && renewed > original;
      });
      expect(monque.isHealthy()).toBe(true);
      await expect(monque.getJob(next._id)).resolves.toMatchObject({ status: JobStatus.PENDING });
      release.resolve();
      await waitForStatus(monque, active._id, JobStatus.COMPLETED);
      await expect(monque.getJob(next._id)).resolves.toMatchObject({ status: JobStatus.PENDING });
      monque.resume();
      await waitForStatus(monque, next._id, JobStatus.COMPLETED);
    } finally {
      release.resolve();
    }
  });

  it("keeps worker pauses after global resume and allows another scheduler to consume", async () => {
    const options = {
      collectionName: uniqueCollectionName("local-only"),
      pollInterval: 20,
      safetyPollInterval: 20,
    };

    const local = new Monque(suite.db, options);
    const other = new Monque(suite.db, options);
    suite.track(local, other);
    await local.initialize();
    await other.initialize();
    const handled: string[] = [];
    local.register("work", () => {
      handled.push("local");
    });
    other.register("work", () => {
      handled.push("other");
    });
    local.pause("work");
    local.pause();
    expect(local.getProcessingState("work")).toMatchObject({ paused: true, globallyPaused: true });
    local.resume();
    expect(local.getProcessingState("work")).toStrictEqual({
      instanceId: local.getProcessingState().instanceId,
      name: "work",
      paused: true,
      globallyPaused: false,
    });
    expect(other.getProcessingState().instanceId).not.toBe(local.getProcessingState().instanceId);
    expect({
      localIsPaused: local.isPaused(),
      localIsPausedWork: local.isPaused("work"),
    }).toStrictEqual({
      localIsPaused: false,
      localIsPausedWork: true,
    });
    const job = await local.enqueue("work", {});
    local.start();
    other.start();
    await waitForStatus(other, job._id, JobStatus.COMPLETED);
    expect(handled).toStrictEqual(["other"]);
  });
});
