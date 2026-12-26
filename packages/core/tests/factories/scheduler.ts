import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { Db } from "mongodb";

import { Monque } from "@/scheduler/monque.js";
import type { MonqueInstrumentation } from "@/scheduler/types.js";

import { createMockContext } from "./context.js";

/** A scheduler on a mocked collection that reports its operations. */
export const makeScheduler = (instrumentation: MonqueInstrumentation) => {
  const { collection, mockCollection } = createMockContext();
  mockCollection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });

  const scheduler = new Monque(fromPartial<Db>({ collection: () => collection }), {
    skipIndexCreation: true,
    instrumentation,
  });

  return { scheduler, mockCollection };
};
