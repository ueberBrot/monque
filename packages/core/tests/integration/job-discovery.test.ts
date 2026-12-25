import type { ChangeStream, ChangeStreamDocument } from "mongodb";
import { Long } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import type { Monque } from "@/scheduler";
import {
  minutesFromNow,
  uniqueCollectionName,
  useSchedulers,
  waitFor,
  waitForStatus,
} from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";

import { spyOnNextCollection } from "./helpers.js";

/** No poll can hide a lost wakeup. */
const NO_POLLS = { pollInterval: 600_000, safetyPollInterval: 600_000 };

const soon = () => new Date(Date.now() + 500);

/** Start the scheduler, and wait until it has looked for jobs. */
const start = async (monque: Monque) => {
  const drained: PromiseWithResolvers<void> = Promise.withResolvers();
  monque.register("idle", () => {
    drained.resolve();
  });
  await monque.enqueue("idle", {});
  monque.start();
  await drained.promise;
};

describe("job discovery", () => {
  const suite = useSchedulers("job-discovery");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads an idle collection once, and claims nothing, whatever the number of workers", async () => {
    const collectionName = uniqueCollectionName("idle");
    const collection = spyOnNextCollection(suite.db, collectionName);
    const { monque } = await suite.create({ ...NO_POLLS, collectionName });
    const reads = vi.spyOn(collection, "aggregate");
    const claims = vi.spyOn(collection, "findOneAndUpdate");

    for (let index = 0; index < 100; index += 1) {
      monque.register(`worker-${index}`, () => {});
    }

    monque.start();
    await waitFor(() => reads.mock.results.length > 0);
    await monque.dispose();

    expect(reads).toHaveBeenCalledOnce();
    expect(claims).not.toHaveBeenCalled();
  });

  it("runs stored jobs when they become due, and not before", async () => {
    const { clock, advance } = createManualClock(Date.now());
    const { monque, collection } = await suite.create({ ...NO_POLLS, clock });
    const nextRunAt = new Date(clock.now() + 1000);
    await collection.insertMany([
      JobFactory.build({ name: "work", data: "future", priority: 100, nextRunAt }),
      JobFactory.build({ name: "work", data: "due", nextRunAt: new Date(clock.now()) }),
      JobFactory.build({ name: "other", data: "other", nextRunAt }),
    ]);
    const received: string[] = [];

    for (const name of ["work", "other"]) {
      monque.register<string>(name, ({ data }) => {
        received.push(data);
      });
    }

    monque.start();
    await waitFor(() => received.length > 0);
    const early = [...received];
    advance(1000);
    await waitFor(() => received.length === 3);

    expect(early).toStrictEqual(["due"]);
    expect(received.toSorted()).toStrictEqual(["due", "future", "other"]);
  });

  it("runs a job that becomes due while a claim finds nothing", async () => {
    const collectionName = uniqueCollectionName("deadline");
    const collection = spyOnNextCollection(suite.db, collectionName);
    const { clock, advance } = createManualClock(Date.now());
    const { monque } = await suite.create({ ...NO_POLLS, clock, collectionName });
    const received: string[] = [];
    monque.register<string>("work", ({ data }) => {
      received.push(data);
    });
    await monque.enqueueMany([
      { name: "work", data: "first" },
      { name: "work", data: "second", runAt: new Date(clock.now() + 1000) },
    ]);
    const claim = collection.findOneAndUpdate.bind(collection);
    const claims = vi.spyOn(collection, "findOneAndUpdate");
    claims.mockImplementation(async (...args) => {
      const job = await claim(...args);

      if (!job) {
        claims.mockRestore();
        advance(1000);
      }

      return job;
    });
    monque.start();
    await waitFor(() => received.length === 2);

    expect(received).toStrictEqual(["first", "second"]);
  });

  const createWithoutStream = async () => {
    const collectionName = uniqueCollectionName("no-stream");
    const collection = spyOnNextCollection(suite.db, collectionName);
    vi.spyOn(collection, "watch").mockImplementation(() => {
      throw new Error("Change streams are not supported");
    });

    return await suite.create({
      ...NO_POLLS,
      collectionName,
      defaultWorkerConcurrency: 1,
      baseRetryInterval: 10,
    });
  };

  describe("without a change stream", () => {
    it("runs new, delayed and failed jobs, and the next one of a full worker", async () => {
      const { monque } = await createWithoutStream();
      const received: string[] = [];
      monque.register<string>("work", ({ data, failCount }) => {
        received.push(data);

        if (data === "failing" && failCount === 0) {
          throw new Error("Failed once");
        }
      });
      await start(monque);
      const runAt = soon();
      await monque.enqueueMany([
        { name: "work", data: "delayed", runAt },
        { name: "work", data: "failing" },
        { name: "work", data: "next" },
      ]);
      await waitFor(() => received.length === 4);

      expect(received.toSorted()).toStrictEqual(["delayed", "failing", "failing", "next"]);
      expect(Date.now()).toBeGreaterThanOrEqual(runAt.getTime());
    });

    it("runs stored jobs once their worker is registered or resumed", async () => {
      const { monque, collection } = await createWithoutStream();
      const received: string[] = [];

      const handler = ({ name }: Job) => {
        received.push(name);
      };

      monque.register("paused", handler);
      monque.pause("paused");
      await collection.insertMany(["late", "paused"].map((name) => JobFactory.build({ name })));
      await start(monque);
      monque.register("late", handler);
      await waitFor(() => received.length === 1);
      monque.resume("paused");
      await waitFor(() => received.length === 2);

      expect(received).toStrictEqual(["late", "paused"]);
    });
  });

  it("runs every other job when stored dates do not fit into JavaScript", async () => {
    const { monque, collection } = await suite.create(NO_POLLS);
    const received: string[] = [];

    for (const name of ["shared", "distant", "soon"]) {
      monque.register<string>(name, ({ data }) => {
        received.push(data);
      });
    }

    const storeRunAt = async (name: string, milliseconds: Long) => {
      const { _id } = await monque.enqueue(name, "invalid", { runAt: minutesFromNow(60) });
      await collection.updateOne({ _id }, [{ $set: { nextRunAt: { $toDate: milliseconds } } }]);
    };

    await storeRunAt("shared", Long.MIN_VALUE);
    await storeRunAt("distant", Long.MAX_VALUE);
    await monque.enqueue("shared", "due");
    await monque.enqueue("soon", "soon", { runAt: soon() });
    monque.start();
    await waitFor(() => received.length === 3);

    expect(received.toSorted()).toStrictEqual(["due", "invalid", "soon"]);
  });

  const createCaseInsensitiveCollection = async () => {
    const collectionName = uniqueCollectionName("collation");
    await suite.db.createCollection(collectionName, { collation: { locale: "en", strength: 2 } });

    return collectionName;
  };

  describe("in a collection that ignores the case of names", () => {
    it("runs jobs whose name differs from the worker in case, whenever they become due", async () => {
      const collectionName = await createCaseInsensitiveCollection();
      const { monque: producer } = await suite.create({ collectionName });
      const { monque: consumer } = await suite.create({ ...NO_POLLS, collectionName });
      const received: string[] = [];
      consumer.register("email", ({ name }) => {
        received.push(name);
      });
      await producer.enqueue("EMAIL", {});
      await producer.enqueue("Email", {}, { runAt: soon() });
      consumer.start();
      await waitFor(() => received.length === 2);
      await producer.enqueue("eMAIL", {}, { runAt: soon() });
      await waitFor(() => received.length === 3);

      expect(received).toStrictEqual(["EMAIL", "Email", "eMAIL"]);
    });

    it("shares the only slot between two workers that match the same jobs", async () => {
      const collectionName = await createCaseInsensitiveCollection();

      const { monque } = await suite.create({
        ...NO_POLLS,
        collectionName,
        instanceConcurrency: 1,
      });

      const handledBy: string[] = [];

      for (const name of ["email", "EMAIL"]) {
        monque.register(name, () => {
          handledBy.push(name);
        });
      }

      await monque.enqueueMany(Array.from({ length: 4 }, () => ({ name: "EMAIL", data: {} })));
      monque.start();
      await waitFor(() => handledBy.length === 4);

      expect(handledBy).toStrictEqual(["email", "EMAIL", "email", "EMAIL"]);
    });
  });

  it("learns only of pending jobs from a change stream, and never of their payloads", async () => {
    const collectionName = uniqueCollectionName("stream");
    const { monque: producer } = await suite.create({ collectionName });
    const observed = spyOnNextCollection(suite.db, collectionName);
    const { monque: consumer, collection } = await suite.create({ ...NO_POLLS, collectionName });
    const connected: PromiseWithResolvers<void> = Promise.withResolvers();
    const changes: ChangeStreamDocument[] = [];
    const watch = observed.watch.bind(observed);
    vi.spyOn(observed, "watch").mockImplementation((pipeline, options) => {
      const stream: ChangeStream = watch(pipeline, options);
      stream.on("change", (change) => {
        changes.push(change);
      });
      stream.once("resumeTokenChanged", () => {
        connected.resolve();
      });

      return stream;
    });
    const received: string[] = [];
    consumer.register<string>("work", ({ data }) => {
      received.push(data);
    });
    consumer.start();
    await connected.promise;

    const job = await producer.enqueue("work", "payload", { runAt: minutesFromNow(60) });
    await producer.rescheduleJob(job._id.toHexString(), new Date());
    await waitForStatus(producer, job._id, JobStatus.COMPLETED);
    await collection.replaceOne({ _id: job._id }, { ...job, nextRunAt: new Date() });
    await waitFor(() => received.length === 2);
    await collection.insertOne(JobFactory.build({ name: "work", status: JobStatus.COMPLETED }));
    await producer.enqueue("barrier", {}, { runAt: minutesFromNow(60) });
    await waitFor(() => changes.length >= 4);

    expect(received).toStrictEqual(["payload", "payload"]);
    expect(
      changes.map((change) => ({
        type: change.operationType,
        fields:
          "fullDocument" in change ? Object.keys(change.fullDocument ?? {}).toSorted() : undefined,
      })),
    ).toStrictEqual(
      ["insert", "update", "replace", "insert"].map((type) => ({
        type,
        fields: ["name", "nextRunAt", "status"],
      })),
    );
  });

  it("opens another change stream after the collection was dropped", async () => {
    const collectionName = uniqueCollectionName("dropped-stream");
    const { monque: producer } = await suite.create({ collectionName });
    const observed = spyOnNextCollection(suite.db, collectionName);
    const { clock, advance } = createManualClock(Date.now());

    const { monque: consumer, collection } = await suite.create({
      ...NO_POLLS,
      clock,
      collectionName,
    });

    const watch = observed.watch.bind(observed);
    let connections = 0;
    vi.spyOn(observed, "watch").mockImplementation((pipeline, options) => {
      const stream: ChangeStream = watch(pipeline, options);
      stream.once("resumeTokenChanged", () => {
        connections += 1;
      });

      return stream;
    });
    const received: string[] = [];
    consumer.register<string>("work", ({ data }) => {
      received.push(data);
    });
    consumer.start();
    await waitFor(() => connections === 1);

    await collection.drop();
    await waitFor(() => {
      advance(1000);

      return connections === 2;
    });
    await producer.enqueue("work", "payload");
    await waitFor(() => received.length === 1);

    expect(received).toStrictEqual(["payload"]);
  });
});
