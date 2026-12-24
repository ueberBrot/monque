import { MonqueScheduler } from "@monque/effect";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Collection, Db, UpdateResult } from "mongodb";

/** A scheduler for tests that never store a job. */
export const makeOfflineScheduler = (schedulerInstanceId: string) => {
  const collection = fromPartial<Collection>({
    findOne: async () => await Promise.resolve(null),
    updateMany: async () => await Promise.resolve(fromPartial<UpdateResult>({})),
  });

  return MonqueScheduler.make(fromPartial<Db>({ collection: () => collection }), {
    schedulerInstanceId,
    skipIndexCreation: true,
  });
};
