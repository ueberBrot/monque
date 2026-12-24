import { randomUUID } from "node:crypto";
import type { Db, ObjectId } from "mongodb";
import { afterAll, afterEach, beforeAll } from "vite-plus/test";

import type { Job, JobCursorFilter, JobStatusType, PersistedJob } from "@/jobs";
import { Monque } from "@/scheduler";
import type { MonqueOptions } from "@/scheduler";
import { getMongoClient } from "@tests/setup/mongodb.js";

/** A new database for this suite, also if other suites use the same name. */
export const getTestDb = async (testName: string): Promise<Db> => {
  const client = await getMongoClient();

  return client.db(`monque_${testName.slice(0, 20)}_${randomUUID().replaceAll("-", "")}`);
};

export const cleanupTestDb = async (db: Db): Promise<void> => {
  await db.dropDatabase();
};

export const uniqueCollectionName = (baseName: string): string => {
  const suffix = Math.random().toString(36).slice(2, 8);

  return `${baseName}_${suffix}`;
};

/** Polls until the condition is true, and throws after the timeout. */
export const waitFor = async (
  condition: () => boolean | PromiseLike<boolean>,
  options: {
    timeout?: number;
    interval?: number;
  } = {},
): Promise<void> => {
  const { timeout = 10_000, interval = 100 } = options;
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Poll sequentially so an async probe cannot overlap the next attempt.
    if (await condition()) {
      return;
    }

    const pause: PromiseWithResolvers<void> = Promise.withResolvers();
    setTimeout(pause.resolve, interval);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Every failed probe must wait its interval before another attempt starts.
    await pause.promise;
  }

  throw new Error(`The condition was not met within ${timeout} ms`);
};

/** Stops all schedulers, and empties the array. */
export const stopMonqueInstances = async (
  instances: { stop: () => Promise<void> }[],
): Promise<void> => {
  await Promise.all(
    instances.map(async (instance) => {
      await instance.stop();
    }),
  );
  instances.length = 0;
};

/**
 * Create schedulers in a database of this suite. They stop after each test, and the database is
 * dropped after the last one.
 */
export const useSchedulers = (suite: string) => {
  const instances: Monque[] = [];
  let database: Db | undefined;

  const db = (): Db => {
    if (!database) {
      throw new Error("The database is ready when the hooks of the suite have run");
    }

    return database;
  };

  beforeAll(async () => {
    database = await getTestDb(suite);
  });
  afterEach(async () => {
    await stopMonqueInstances(instances);
  });
  afterAll(async () => {
    await cleanupTestDb(db());
  });

  const track = (...monques: Monque[]): void => {
    instances.push(...monques);
  };

  /** Initialize a scheduler, by default on a new collection. */
  const create = async (options: MonqueOptions = {}) => {
    const { collectionName = uniqueCollectionName("jobs") } = options;
    const monque = new Monque(db(), { ...options, collectionName });
    track(monque);
    await monque.initialize();

    return { monque, collection: db().collection<Job>(collectionName) };
  };

  return {
    create,
    track,
    get db() {
      return db();
    },
  };
};

/** Reads all matching jobs of a scheduler, oldest ID first. */
export const listJobs = async <T = unknown>(
  monque: Monque,
  filter: JobCursorFilter = {},
): Promise<PersistedJob<T>[]> => {
  const { jobs } = await monque.getJobsWithCursor<T>({ filter, limit: 1000 });

  return jobs;
};

/** The date that is so many minutes from now, or before now if the number is negative. */
export const minutesFromNow = (minutes: number): Date => new Date(Date.now() + minutes * 60_000);

/** Polls until a job has a status. */
export const waitForStatus = async (
  monque: Monque,
  id: ObjectId,
  status: JobStatusType,
  options?: Parameters<typeof waitFor>[1],
): Promise<void> => {
  await waitFor(async () => {
    const job = await monque.getJob(id);

    return job?.status === status;
  }, options);
};
