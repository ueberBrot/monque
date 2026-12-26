import type { Document, WithId } from "mongodb";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { CursorDirection, JobCursorSortDirection, JobCursorSortField } from "@/jobs";
import { CursorListing } from "@/scheduler/services/cursor-listing.js";
import { InvalidCursorError, InvalidJobQueryError } from "@/shared";
import { createMockContext, fakeCursor, JobFactory } from "@tests/factories";
import { rejectionOf } from "@tests/setup/rejection.js";

const BY_UPDATE = {
  by: JobCursorSortField.UPDATED_AT,
  direction: JobCursorSortDirection.DESC,
};

const ID = "507f1f77bcf86cd799439011";

const DATE = String(Date.UTC(2026, 1, 1));

interface CursorPayload {
  readonly id?: string | number | null;
  readonly by?: string;
  readonly direction?: string;
  readonly date?: string | number | null;
}

const cursorOf = (payload: CursorPayload): string =>
  Buffer.from(JSON.stringify(payload)).toString("base64url");

describe(CursorListing, () => {
  let ctx: ReturnType<typeof createMockContext>;

  /** MongoDB adds the date for the cursor to each job. */
  const returnJobs = (jobs: WithId<Document>[]) => {
    ctx.mockCollection.aggregate.mockReturnValue(
      fakeCursor(jobs.map((job) => ({ cursorDate: null, ...job }))),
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
      expect(ctx.mockCollection.aggregate).toHaveBeenCalledWith(
        [{ $match: {} }, { $sort: { _id: 1 } }, { $limit: 51 }, { $set: { cursorDate: null } }],
        { maxTimeMS: 30_000 },
      );
    });
    it.each([
      { problem: "no base64", cursor: "!!!InvalidBase64!!!" },
      { problem: "no JSON", cursor: Buffer.from("{").toString("base64url") },
      { problem: "no fields", cursor: cursorOf({}) },
      ...[
        { id: null },
        { id: 42 },
        { id: "not-an-id" },
        { date: "" },
        { date: 123 },
        { date: "not-a-date" },
        { date: "9223372036854775808" },
        { date: "-9223372036854775809" },
      ].map((change) => ({
        problem: JSON.stringify(change),
        cursor: cursorOf({ id: ID, ...BY_UPDATE, date: DATE, ...change }),
      })),
    ])("rejects a cursor with $problem before it reads jobs", async ({ cursor }) => {
      const error = await rejectionOf(listing.getJobsWithCursor({ cursor, sort: BY_UPDATE }));
      expect(error).toBeInstanceOf(InvalidCursorError);
      expect(error.message).toBe("Invalid cursor payload");
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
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
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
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
      expect(ctx.mockCollection.aggregate).toHaveBeenLastCalledWith(expect.anything(), {
        maxTimeMS: 30_000,
      });

      const [fullRead, summaryRead] = ctx.mockCollection.aggregate.mock.calls.map(
        ([pipeline]) => pipeline,
      );

      expect(fullRead).not.toContainEqual({ $unset: "data" });
      expect(summaryRead).toContainEqual({ $unset: "data" });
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
        expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      },
    );
  });
});
