import { describe, expect, it } from "vite-plus/test";

import type { Job } from "@/jobs";
import { waitFor, useSchedulers } from "@test-utils/test-utils.js";
import { requireValue } from "@tests/setup/require-value.js";

describe("heartbeat mechanism", () => {
  const suite = useSchedulers("heartbeat");

  describe("heartbeat updates during processing", () => {
    it.each([
      { options: {}, lease: 300_000, heartbeat: 30_000 },
      { options: { leaseDuration: 5005 }, lease: 5005, heartbeat: 500 },
      { options: { leaseDuration: 3_600_000 }, lease: 3_600_000, heartbeat: 30_000 },
    ])("claims a job for $lease ms and renews it every $heartbeat ms", async (expected) => {
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      const claimed: PromiseWithResolvers<Job> = Promise.withResolvers();
      const { monque } = await suite.create(expected.options);
      monque.register("test-job", async (job) => {
        claimed.resolve(job);
        await release.promise;
      });
      await monque.enqueue("test-job", {});
      monque.start();

      try {
        const { heartbeatInterval, lastHeartbeat, leaseExpiresAt } = await claimed.promise;
        expect({
          heartbeatInterval,
          lease: requireValue(leaseExpiresAt).getTime() - requireValue(lastHeartbeat).getTime(),
        }).toStrictEqual({ heartbeatInterval: expected.heartbeat, lease: expected.lease });
      } finally {
        release.resolve();
      }
    });

    it("renews the heartbeat of a running job again and again", async () => {
      const { monque, collection } = await suite.create({ leaseDuration: 5000, pollInterval: 50 });
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.register("test-job", async () => {
        started.resolve();
        await release.promise;
      });

      try {
        const job = await monque.enqueue("test-job", { value: 1 });
        monque.start();
        await started.promise;
        const heartbeats = new Set<number>();
        await waitFor(
          async () => {
            const stored = await collection.findOne({ _id: job._id });
            heartbeats.add(requireValue(stored?.lastHeartbeat).getTime());

            return heartbeats.size === 3;
          },
          { timeout: 10_000, interval: 20 },
        );
        expect([...heartbeats]).toStrictEqual(
          [...heartbeats].toSorted((left, right) => left - right),
        );
      } finally {
        release.resolve();
      }
    });
  });
});
