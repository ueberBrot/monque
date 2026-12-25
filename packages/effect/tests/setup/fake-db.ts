import { JobStatus } from "@monque/core";
import type { PersistedJob } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Schema from "effect/Schema";
import { ObjectId } from "mongodb";
import type { AggregationCursor, Collection, Db, UpdateResult } from "mongodb";
import { vi } from "vite-plus/test";

type CollectionOverrides = Parameters<typeof fromPartial<Collection>>[0];

/** A collection without jobs that accepts every write, and reports a due `mail` job to discovery. */
export const fakeCollection = (overrides: CollectionOverrides = {}): Collection =>
  fromPartial<Collection>({
    updateMany: async () => await Promise.resolve(fromPartial<UpdateResult>({})),
    findOne: async () => await Promise.resolve(null),
    aggregate: () =>
      fromPartial<AggregationCursor>({
        toArray: async () => await Promise.resolve([{ worker: "mail", nextRunAt: new Date(0) }]),
      }),
    options: async () => await Promise.resolve({ collation: { locale: "en" } }),
    ...overrides,
  });

export const fakeDb = (overrides?: CollectionOverrides): Db => {
  const collection = fakeCollection(overrides);

  return fromPartial<Db>({ collection: () => collection });
};

const claimUpdate = Schema.Tuple([
  Schema.Struct({
    $set: Schema.Struct({ claimId: Schema.Struct({ $literal: Schema.String }) }),
  }),
]);

const readClaimUpdate = Schema.decodeUnknownSync(claimUpdate);

/** Hand out one claimed job, then none. */
export const claimOnce = (job: PersistedJob) =>
  vi
    .fn<Collection["findOneAndUpdate"]>()
    .mockImplementationOnce(async (_filter, update) => {
      const [{ $set }] = readClaimUpdate(update);

      return await Promise.resolve({ ...job, claimId: $set.claimId.$literal });
    })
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
