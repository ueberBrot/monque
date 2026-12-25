// @effect-diagnostics unstableApiUsage:off
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { MongoDBContainer } from "@testcontainers/mongodb";
import type { StartedMongoDBContainer } from "@testcontainers/mongodb";
import * as Effect from "effect/Effect";

import { Identity, startHost } from "./host";

describe("scheduler of @monque/effect", () => {
  let container: StartedMongoDBContainer;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:8").start();
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
  });

  it.live("runs every operation of the Management API", () =>
    Effect.gen(function* exerciseOperations() {
      const host = yield* startHost({
        uri: `${container.getConnectionString()}/?directConnection=true`,
        management: {
          serializePayload: () => Effect.die("mail has its own serializer"),
          serializePayloadByJobName: {
            mail: ({ context }) =>
              Effect.gen(function* redact() {
                return { service: yield* Identity, viewer: context };
              }),
          },
          serializeText: ({ text }) =>
            Identity.pipe(Effect.map((service) => `${text} for ${service}`)),
        },
      });

      const client = host.client("alice");
      const job = yield* host.scheduler.enqueue("mail", { secret: "hidden" }, { uniqueKey: "key" });
      const id = job._id.toHexString();
      const params = { id };
      const mail = { name: "mail" };
      const instance = { instanceId: "proof-686" };
      const nextRunAt = "2030-01-01T00:00:00.000Z";
      const payload = { service: "alice", viewer: "alice" };

      const reads = yield* Effect.promise(async () => ({
        health: await client.health(),
        queueViews: await client.queueViews(),
        jobs: await client.jobs({}),
        summaries: await client.jobs({ view: "summary" }),
        jobStats: await client.jobStats({}),
        job: await client.job({ params }),
      }));

      expect(reads).toMatchObject({
        health: { status: "unavailable" },
        queueViews: { queueViews: [mail] },
        jobs: { jobs: [{ id, payload }] },
        summaries: { jobs: [{ id, payload: null }] },
        jobStats: { pending: 1 },
        job: { id, payload, uniqueKey: "key for alice" },
      });

      const mutations = yield* Effect.promise(async () => ({
        setJobPriority: await client.setJobPriority({ params, body: { priority: 7 } }),
        rescheduleJob: await client.rescheduleJob({ params, body: { nextRunAt } }),
        cancelJob: await client.cancelJob({ params }),
        retryJob: await client.retryJob({ params }),
        cancelJobs: await client.cancelJobs(mail),
        retryJobs: await client.retryJobs(mail),
        deleteJob: await client.deleteJob({ params }),
      }));

      expect(mutations).toMatchObject({
        setJobPriority: { priority: 7 },
        rescheduleJob: { nextRunAt },
        cancelJob: { status: "cancelled" },
        retryJob: { status: "pending" },
        cancelJobs: { count: 1 },
        retryJobs: { count: 1 },
        deleteJob: { deleted: true },
      });

      yield* host.scheduler.now("mail", {});

      const controls = yield* Effect.promise(async () => ({
        deleteJobs: await client.deleteJobs(mail),
        pauseProcessing: await client.pauseProcessing(instance),
        processingState: await client.processingState(),
        resumeProcessing: await client.resumeProcessing(instance),
      }));

      expect(controls).toMatchObject({
        deleteJobs: { count: 1 },
        pauseProcessing: { paused: true },
        processingState: { paused: true },
        resumeProcessing: { paused: false },
      });
    }),
  );
});
