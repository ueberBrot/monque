import { fromAny } from "@total-typescript/shoehorn";
import type { Collection, Document, Filter, FindCursor } from "mongodb";
import type { Mock } from "vite-plus/test";
import { z } from "zod";

import type { MockFunction } from "./mock-function.js";

const claimUpdate = z.tuple([
  z.object({
    $set: z.object({
      claimId: z.union([
        z.object({ $literal: z.string() }).transform(({ $literal }) => [$literal]),
        z
          .object({
            $arrayElemAt: z.tuple([z.object({ $literal: z.array(z.string()) }), z.unknown()]),
          })
          .transform(({ $arrayElemAt: [{ $literal }] }) => $literal),
      ]),
    }),
  }),
]);

/** The heartbeat writes among all `updateMany` calls. Recovery uses the same collection method. */
export const renewals = (updateMany: Mock<MockFunction<Collection["updateMany"]>>) =>
  updateMany.mock.calls.filter(([filter]) => !("$or" in filter));

/** The IDs that an update writes to the jobs that it claims. Any other update writes none. */
export const readClaimIds = (update: Document): readonly string[] =>
  claimUpdate.safeParse(update).data?.[0].$set.claimId ?? [];

const claimFilter = z.object({ claimId: z.object({ $in: z.array(z.string()) }) });

interface ClaimCommands {
  readonly findOneAndUpdate: (
    filter: Filter<Document>,
    update: Document,
    options?: Document,
  ) => Promise<Document | null>;
  readonly find: (
    filter: Filter<Document>,
    options?: Document,
  ) => Pick<FindCursor<Document>, "toArray">;
}

/**
 * Write the claim IDs into the jobs that a mocked collection returns, as MongoDB does. A claim finds
 * its jobs by them.
 */
export const withClaimIds = (
  mock: Partial<Record<"find" | "findOneAndUpdate", (...args: never[]) => object>>,
): Collection => {
  const commands = fromAny<ClaimCommands, unknown>(mock);

  const stamped: ClaimCommands = {
    findOneAndUpdate: async (filter, update, options) => {
      const job = await commands.findOneAndUpdate(filter, update, options);
      const [claimId] = readClaimIds(update);

      return job && claimId !== undefined ? Object.assign(job, { claimId }) : job;
    },
    find: (filter, options) => {
      const { find } = commands;
      const cursor = find(filter, options);
      const claimIds = claimFilter.safeParse(filter).data?.claimId.$in;

      return claimIds
        ? {
            toArray: async () => {
              const jobs = await cursor.toArray();

              for (const [index, job] of jobs.entries()) {
                job["claimId"] ??= claimIds[index];
              }

              return jobs;
            },
          }
        : cursor;
    },
  };

  const collection: unknown = Object.create(mock);

  return fromAny<Collection, unknown>(
    Object.assign(fromAny<Document, unknown>(collection), stamped),
  );
};

const discoveryPipeline = z
  .tuple([z.object({ $match: z.object({ name: z.object({ $in: z.array(z.string()) }) }) })])
  .rest(z.unknown());

/** The answer to a discovery that finds a due job of every worker. */
export const everyNameIsDue = (pipeline: Document[] | undefined): Document[] => {
  const names = discoveryPipeline.safeParse(pipeline).data?.[0].$match.name.$in ?? [];

  return names.map((name) => ({ worker: name, nextRunAt: new Date(0) }));
};

/** The IDs of all claims for one job, in the order in which they were sent. */
export const sentClaimIds = (
  findOneAndUpdate: Mock<MockFunction<Collection["findOneAndUpdate"]>>,
): string[] => findOneAndUpdate.mock.calls.flatMap(([, update]) => readClaimIds(update));
