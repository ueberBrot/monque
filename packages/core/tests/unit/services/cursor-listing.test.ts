import { fromPartial } from "@total-typescript/shoehorn";
import type { Document, WithId } from "mongodb";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { CursorDirection, JobCursorSortDirection, JobCursorSortField } from "@/jobs";
import { CursorListing } from "@/scheduler/services/cursor-listing.js";
import { InvalidCursorError, InvalidJobQueryError } from "@/shared";
import { createMockContext, JobFactory } from "@tests/factories";
import { rejectionOf } from "@tests/setup/rejection.js";

const BY_UPDATE = {
  by: JobCursorSortField.UPDATED_AT,
  direction: JobCursorSortDirection.DESC,
};

const ID = "507f1f77bcf86cd799439011";

const DATE = "2026-02-01T12:00:00.000Z";

interface CursorPayload {
  readonly id?: string | number | null;
  readonly by?: string;
  readonly direction?: string;
  readonly date?: string | number | null;
}

const cursorOf = (payload: CursorPayload): string =>
  Buffer.from(JSON.stringify(payload)).toString("base64url");

const readOptions = (sort: Record<string, number>, limit = 50) => ({
  sort,
  limit: limit + 1,
  maxTimeMS: 30_000,
});

describe(CursorListing, () => {
  let ctx: ReturnType<typeof createMockContext>;

  const returnJobs = (jobs: WithId<Document>[]) => {
    ctx.mockCollection.find.mockReturnValue(
      fromPartial({ toArray: async () => await Promise.resolve([...jobs]) }),
    );
  };

  let listing: CursorListing;
  beforeEach(() => {
    ctx = createMockContext();
    listing = new CursorListing(ctx.collection);
  });

  describe("cursors", () => {
    it.each(["", null])("treats the cursor %j as the first page", async (cursor) => {
      returnJobs([]);
      const page = await listing.getJobsWithCursor({ cursor });
      expect(page).toStrictEqual({
        jobs: [],
        cursor: null,
        hasNextPage: false,
        hasPreviousPage: false,
      });
      expect(ctx.mockCollection.find).toHaveBeenCalledWith({}, readOptions({ _id: 1 }));
    });
    it.each([
      { problem: "no base64", cursor: "!!!InvalidBase64!!!" },
      { problem: "no JSON", cursor: Buffer.from("{").toString("base64url") },
      { problem: "no fields", cursor: cursorOf({}) },
      ...[
        { id: null },
        { id: 42 },
        { id: "not-an-id" },
        { date: null },
        { date: 123 },
        { date: "not-a-date" },
        { by: "identifier" },
      ].map((change) => ({
        problem: JSON.stringify(change),
        cursor: cursorOf({ id: ID, ...BY_UPDATE, date: DATE, ...change }),
      })),
    ])("rejects a cursor with $problem before it reads jobs", async ({ cursor }) => {
      const error = await rejectionOf(listing.getJobsWithCursor({ cursor, sort: BY_UPDATE }));
      expect(error).toBeInstanceOf(InvalidCursorError);
      expect(error.message).toBe("Invalid cursor payload");
      expect(ctx.mockCollection.find).not.toHaveBeenCalled();
    });
    it.each([
      { by: "identifier", direction: "asc", date: null },
      { by: "createdAt", direction: "desc", date: DATE },
      { by: "updatedAt", direction: "asc", date: DATE },
    ])("rejects a cursor for another sort: %j", async (sort) => {
      const cursor = cursorOf({ ...sort, id: ID });
      await expect(listing.getJobsWithCursor({ cursor, sort: BY_UPDATE })).rejects.toThrow(
        new InvalidCursorError("Cursor does not match requested sort"),
      );
      expect(ctx.mockCollection.find).not.toHaveBeenCalled();
    });
  });
  describe("page assembly", () => {
    it("shows a page that it reads backward in the order of the sort, without the extra job", async () => {
      const jobs = JobFactory.buildList(4);
      returnJobs(jobs);

      const page = await listing.getJobsWithCursor({
        limit: 3,
        direction: CursorDirection.BACKWARD,
      });

      expect(page).toMatchObject({
        jobs: jobs.slice(0, 3).toReversed(),
        hasPreviousPage: true,
        hasNextPage: false,
        cursor: cursorOf({
          id: String(jobs[2]?._id),
          by: "identifier",
          direction: "asc",
          date: null,
        }),
      });
    });
    it("omits payloads from summary reads and shares full listing cursors", async () => {
      const job = JobFactory.build({ data: { private: "payload" } });
      returnJobs([job]);
      const full = await listing.getJobsWithCursor();
      const summary = await listing.getJobSummariesWithCursor();
      expect(summary.cursor).toBe(full.cursor);
      expect(summary.jobs[0]).not.toHaveProperty("data");
      expect(ctx.mockCollection.find).toHaveBeenLastCalledWith(
        {},
        { ...readOptions({ _id: 1 }), projection: { data: 0 } },
      );
    });
    it.each([0, 1.5, 1001, Number.NaN])(
      "rejects invalid page size %s before reading",
      async (limit) => {
        await expect(listing.getJobsWithCursor({ limit })).rejects.toBeInstanceOf(
          InvalidJobQueryError,
        );
        await expect(listing.getJobSummariesWithCursor({ limit })).rejects.toBeInstanceOf(
          InvalidJobQueryError,
        );
        expect(ctx.mockCollection.find).not.toHaveBeenCalled();
      },
    );
  });
});
