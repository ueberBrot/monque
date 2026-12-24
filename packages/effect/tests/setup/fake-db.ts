import { JobStatus } from "@monque/core";
import type { PersistedJob } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { Collection, Db, UpdateResult } from "mongodb";
import { vi } from "vite-plus/test";

type CollectionOverrides = Parameters<typeof fromPartial<Collection>>[0];

/** A database whose collection is empty and accepts every write. */
export const fakeCollection = (overrides: CollectionOverrides = {}): Collection =>
  fromPartial<Collection>({
    updateMany: async () => await Promise.resolve(fromPartial<UpdateResult>({})),
    findOne: async () => await Promise.resolve(null),
    options: async () => await Promise.resolve({ collation: { locale: "en" } }),
    ...overrides,
  });

export const fakeDb = (overrides?: CollectionOverrides): Db => {
  const collection = fakeCollection(overrides);

  return fromPartial<Db>({ collection: () => collection });
};

/** Hand out one claimed job, then none. */
export const claimOnce = (job: PersistedJob) =>
  vi
    .fn<Collection["findOneAndUpdate"]>()
    .mockResolvedValueOnce(job)
    .mockResolvedValueOnce({ ...job, status: JobStatus.COMPLETED })
    .mockResolvedValue(null);

export const processingJob = (name: string): PersistedJob => ({
  name,
  _id: new ObjectId(),
  data: {},
  status: JobStatus.PROCESSING,
  priority: 0,
  failCount: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
  nextRunAt: new Date(),
  lockedAt: new Date(),
  claimedBy: "test-instance",
});
