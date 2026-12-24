import type { Collection, Db } from "mongodb";
import { ObjectId } from "mongodb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { Monque } from "@/scheduler";
import { TEST_CONSTANTS } from "@test-utils/constants.js";
import {
  cleanupTestDb,
  clearCollection,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
} from "@test-utils/test-utils.js";
import { JobFactory, JobFactoryHelpers } from "@tests/factories/job.factory.js";

/** Test-specific job names to avoid collision */
const JOB_NAMES = {
  EMAIL: "send-email",
} as const;

describe("getJob()", () => {
  let db: Db;
  let collectionName: string;
  let collection: Collection;
  const monqueInstances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("inspection-getJob");
  });

  beforeEach(() => {
    collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
    collection = db.collection(collectionName);
  });

  afterEach(async () => {
    await stopMonqueInstances(monqueInstances);

    if (collectionName) {
      await clearCollection(db, collectionName);
    }
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });
  describe("basic lookup", () => {
    it("should return job by ObjectId", async () => {
      const monque = new Monque(db, { collectionName });
      monqueInstances.push(monque);
      await monque.initialize();
      const seedJob = JobFactory.build({ name: JOB_NAMES.EMAIL });
      await collection.insertOne(seedJob);
      const job = await monque.getJob(seedJob._id);
      expect(job).not.toBeNull();
      expect(job?._id.toString()).toBe(seedJob._id.toString());
      expect(job?.name).toBe(JOB_NAMES.EMAIL);
    });

    it("should return null for non-existent job", async () => {
      const monque = new Monque(db, { collectionName });
      monqueInstances.push(monque);
      await monque.initialize();
      const nonExistentId = new ObjectId();
      const job = await monque.getJob(nonExistentId);
      expect(job).toBeNull();
    });

    it("should return job with all fields", async () => {
      const monque = new Monque(db, { collectionName });
      monqueInstances.push(monque);
      await monque.initialize();
      const futureDate = new Date(Date.now() + 60_000);

      const seedJob = JobFactory.build({
        name: JOB_NAMES.EMAIL,
        nextRunAt: futureDate,
        uniqueKey: "test-unique-key",
      });

      await collection.insertOne(seedJob);
      const job = await monque.getJob(seedJob._id);
      expect({
        hasObjectId: job?._id instanceof ObjectId,
        hasCreationDate: job?.createdAt instanceof Date,
        hasUpdateDate: job?.updatedAt instanceof Date,
      }).toStrictEqual({ hasObjectId: true, hasCreationDate: true, hasUpdateDate: true });
      expect({
        jobName: job?.name,
        jobStatus: job?.status,
      }).toStrictEqual({
        jobName: JOB_NAMES.EMAIL,
        jobStatus: JobStatus.PENDING,
      });
      expect(job?.nextRunAt.getTime()).toBe(futureDate.getTime());
      expect({
        jobUniqueKey: job?.uniqueKey,
        jobFailCount: job?.failCount,
      }).toStrictEqual({
        jobUniqueKey: "test-unique-key",
        jobFailCount: 0,
      });
    });
  });
  describe("type safety", () => {
    it("should preserve generic type for job data", async () => {
      const monque = new Monque(db, { collectionName });
      monqueInstances.push(monque);
      await monque.initialize();

      interface EmailJobData {
        to: string;
        subject: string;
      }

      const seedJob = JobFactoryHelpers.withData<EmailJobData>(
        { to: "test@example.com", subject: "Hello" },
        { name: JOB_NAMES.EMAIL },
      );

      await collection.insertOne(seedJob);
      const job = await monque.getJob<EmailJobData>(seedJob._id);
      expect({
        jobDataTo: job?.data.to,
        jobDataSubject: job?.data.subject,
      }).toStrictEqual({
        jobDataTo: "test@example.com",
        jobDataSubject: "Hello",
      });
    });
  });
  describe("error handling", () => {
    it("should throw when not initialized", async () => {
      const monque = new Monque(db, { collectionName });
      monqueInstances.push(monque);
      const someId = new ObjectId();
      await expect(monque.getJob(someId)).rejects.toThrow("not initialized");
    });
  });
});
