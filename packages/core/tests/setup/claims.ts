import type { Collection, Document } from "mongodb";
import type { Mock } from "vite-plus/test";
import { z } from "zod";

import type { MockFunction } from "./mock-function.js";

const claimUpdate = z.tuple([
  z.object({ $set: z.object({ claimId: z.object({ $literal: z.string() }) }) }),
]);

/** The heartbeat writes among all `updateMany` calls. Recovery uses the same collection method. */
export const renewals = (updateMany: Mock<MockFunction<Collection["updateMany"]>>) =>
  updateMany.mock.calls.filter(([filter]) => !("$or" in filter));

/** The ID that an update writes to the jobs that it claims, or undefined for any other update. */
export const readClaimId = (update: Document): string | undefined =>
  claimUpdate.safeParse(update).data?.[0].$set.claimId.$literal;

/** The IDs of all claims for one job, in the order in which they were sent. */
export const sentClaimIds = (
  findOneAndUpdate: Mock<MockFunction<Collection["findOneAndUpdate"]>>,
): string[] => findOneAndUpdate.mock.calls.flatMap(([, update]) => readClaimId(update) ?? []);
