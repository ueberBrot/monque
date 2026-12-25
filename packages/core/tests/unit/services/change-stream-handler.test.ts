import { EventEmitter } from "node:events";
import { fromPartial } from "@total-typescript/shoehorn";
import type { ChangeStream } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { ChangeStreamHandler } from "@/scheduler/services/change-stream-handler.js";
import type { PendingNotificationSink } from "@/scheduler/services/pending-notification-router.js";
import { systemClock } from "@/scheduler/system-clock.js";
import { createMockContext } from "@tests/factories";
import { objectContainingMatcher } from "@tests/setup/matchers.js";
import type { MockFunction } from "@tests/setup/mock-function.js";

const createStream = (closing = Promise.resolve()) =>
  // oxlint-disable-next-line unicorn/prefer-event-target -- MongoDB cursors use Node EventEmitter delivery and error-listener semantics.
  Object.assign(new EventEmitter(), {
    closed: false,
    close: vi.fn<MockFunction<ChangeStream["close"]>>().mockReturnValue(closing),
  });

const insertOf = (name?: string) => ({
  operationType: "insert",
  fullDocument: { status: JobStatus.PENDING, ...(name !== undefined && { name }) },
});

const recordingSink = () => ({
  notifyObservedJob: vi.fn<PendingNotificationSink["notifyObservedJob"]>(),
  setChangeStreamActive: vi.fn<PendingNotificationSink["setChangeStreamActive"]>(),
});

describe(ChangeStreamHandler, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let pendingNotifications: ReturnType<typeof recordingSink>;
  let handler: ChangeStreamHandler;

  let streams: ReturnType<typeof createStream>[];
  let stream: ReturnType<typeof createStream>;
  beforeEach(() => {
    ctx = createMockContext();
    pendingNotifications = recordingSink();
    handler = new ChangeStreamHandler(
      {
        collection: ctx.collection,
        isRunning: ctx.isRunning,
        emit: (...event) => ctx.emit(...event),
        clock: systemClock,
      },
      pendingNotifications,
    );
    streams = [];
    stream = createStream();
    vi.spyOn(ctx.mockCollection, "watch").mockImplementation(() => {
      const cursor = streams.length === 0 ? stream : createStream();
      streams.push(cursor);

      return fromPartial<ChangeStream>(cursor);
    });
  });
  afterEach(async () => {
    await handler.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("opens the cursor late, and removes its listeners and timers for good", async () => {
    vi.useFakeTimers();
    expect(streams).toHaveLength(0);
    handler.setup();
    stream.emit("error", new Error("Disconnected"));
    vi.advanceTimersByTime(1000);
    const [, replacement] = streams;
    await handler.dispose();
    expect({
      closures: replacement?.close.mock.calls.length,
      changes: replacement?.listenerCount("change"),
      tokens: replacement?.listenerCount("resumeTokenChanged"),
      closes: replacement?.listenerCount("close"),
    }).toStrictEqual({ closures: 1, changes: 0, tokens: 0, closes: 0 });
    handler.setup();
    vi.advanceTimersByTime(10_000);
    expect(streams).toHaveLength(2);
  });

  it("doubles the wait before each reconnect, and reports a fallback after the third one", () => {
    vi.useFakeTimers();
    handler.setup();

    for (const [reconnects, wait] of [1000, 2000, 4000].entries()) {
      streams.at(-1)?.emit("error", new Error("Disconnected"));
      expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(false);
      vi.advanceTimersByTime(wait - 1);
      expect(streams).toHaveLength(reconnects + 1);
      vi.advanceTimersByTime(1);
      expect(streams).toHaveLength(reconnects + 2);
    }

    const error = new Error("Still disconnected");
    ctx.emitHistory.length = 0;
    streams.at(-1)?.emit("error", error);
    vi.advanceTimersByTime(60_000);
    expect(streams).toHaveLength(4);
    expect(ctx.emitHistory).toStrictEqual([
      { event: "changestream:error", payload: { error } },
      {
        event: "changestream:fallback",
        payload: { reason: "Exhausted 3 reconnection attempts: Still disconnected" },
      },
    ]);
  });

  it.each([
    { restart: "after a close", close: true },
    { restart: "without a close", close: false },
  ])("starts again $restart, and forgets the failures from before", async ({ close }) => {
    vi.useFakeTimers();
    handler.setup();
    stream.emit("error", new Error("Disconnected"));

    if (close) {
      await handler.close();
    }

    handler.setup();
    vi.advanceTimersByTime(10_000);
    expect(streams).toHaveLength(2);
    streams[1]?.emit("error", new Error("Disconnected"));
    vi.advanceTimersByTime(1000);
    expect(streams).toHaveLength(3);
  });

  it("waits for every cursor that still closes before it is disposed", async () => {
    const closed: PromiseWithResolvers<void> = Promise.withResolvers();
    stream.close.mockReturnValue(closed.promise);
    const onDisposed = vi.fn<() => void>();
    handler.setup();
    handler.setup();
    const disposal = handler.dispose().then(onDisposed);
    await vi.waitFor(() => {
      expect(streams[1]?.close).toHaveBeenCalledOnce();
    });
    expect(onDisposed).not.toHaveBeenCalled();
    closed.resolve();
    await disposal;
  });

  it("closes a cursor whose scheduler stops while it opens", async () => {
    vi.spyOn(ctx.mockCollection, "watch").mockImplementation(() => {
      void handler.close();

      return fromPartial<ChangeStream>(stream);
    });
    handler.setup();
    await handler.dispose();
    expect(stream.close).toHaveBeenCalledOnce();
    expect(stream.eventNames()).toStrictEqual(["error"]);
    expect(ctx.emitHistory).toStrictEqual([]);
  });

  it("does not reconnect for a cursor that a restart replaces while it closes", async () => {
    vi.useFakeTimers();
    stream.close.mockImplementationOnce(async () => {
      handler.setup();
      await Promise.resolve();
    });
    handler.setup();
    stream.emit("error", new Error("Disconnected"));
    vi.advanceTimersByTime(10_000);
    expect(streams).toHaveLength(2);
    await handler.dispose();
    expect(streams.map(({ close }) => close.mock.calls.length)).toStrictEqual([1, 1]);
  });

  describe("setup", () => {
    it("opens one cursor when closing the previous one starts another setup", () => {
      stream.close.mockImplementationOnce(async () => {
        handler.setup();
        await Promise.resolve();
      });
      handler.setup();
      handler.setup();
      expect(streams).toHaveLength(2);
      expect(streams[1]?.close).not.toHaveBeenCalled();
    });

    it("closes and detaches the replaced cursor before delivering from its replacement", async () => {
      handler.setup();
      const [staleChange] = stream.listeners("change");
      const [staleError] = stream.listeners("error");
      handler.setup();
      await Promise.resolve();
      expect(stream.close).toHaveBeenCalledOnce();
      expect({
        change: stream.listenerCount("change"),
        token: stream.listenerCount("resumeTokenChanged"),
      }).toStrictEqual({ change: 0, token: 0 });
      ctx.emitHistory.length = 0;
      staleChange?.(insertOf());
      staleError?.(new Error("Obsolete cursor"));
      expect(ctx.emitHistory).toStrictEqual([]);
      expect(pendingNotifications.notifyObservedJob).not.toHaveBeenCalled();
      expect(streams[1]?.close).not.toHaveBeenCalled();
    });

    it("closes the cursor when listener registration fails", async () => {
      vi.spyOn(stream, "on").mockImplementation(() => {
        throw new Error("Cannot register listener");
      });
      stream.close.mockRejectedValue(new Error("Cannot close cursor"));
      handler.setup();
      expect(ctx.emitHistory).toContainEqual({
        event: "changestream:fallback",
        payload: { reason: "Cannot register listener" },
      });
      await handler.close();
      expect(stream.close).toHaveBeenCalledOnce();
    });

    it("reports when the stream is open and when it is closed", async () => {
      handler.setup();
      expect(ctx.emitHistory).toStrictEqual([
        { event: "changestream:connected", payload: undefined },
      ]);
      await handler.close();
      expect(ctx.emitHistory.slice(1)).toStrictEqual([
        { event: "changestream:closed", payload: undefined },
      ]);
      expect(pendingNotifications.setChangeStreamActive.mock.calls).toStrictEqual([
        [true],
        [false],
      ]);
      expect(stream.close).toHaveBeenCalledOnce();
    });

    it("reports a fallback if the collection cannot open a stream", () => {
      ctx.mockCollection.watch.mockImplementation(() => {
        throw new Error("Change streams not available");
      });
      handler.setup();
      expect(ctx.emitHistory).toStrictEqual([
        { event: "changestream:fallback", payload: { reason: "Change streams not available" } },
      ]);
    });
  });
  describe("cursor changes", () => {
    const due = new Date(0);

    it.each([
      {
        operationType: "update",
        fullDocument: { name: "email", nextRunAt: due },
        call: ["email", due],
      },
      { operationType: "insert", fullDocument: { name: "email" }, call: ["email", undefined] },
      { operationType: "insert", fullDocument: { nextRunAt: due }, call: [] },
    ])("forwards an $operationType of $fullDocument", ({ operationType, fullDocument, call }) => {
      handler.setup();
      stream.emit("change", {
        operationType,
        fullDocument: { ...fullDocument, status: JobStatus.PENDING },
      });
      expect(pendingNotifications.notifyObservedJob.mock.calls).toStrictEqual([call]);
    });

    it("ignores a job that another scheduler has already claimed", () => {
      handler.setup();
      stream.emit("change", {
        operationType: "update",
        fullDocument: { status: JobStatus.PROCESSING, name: "email", nextRunAt: due },
      });
      expect(pendingNotifications.notifyObservedJob).not.toHaveBeenCalled();
    });
  });
  describe("cursor errors", () => {
    it("resets backoff only after a successful server response", () => {
      vi.useFakeTimers();
      handler.setup();
      streams.at(-1)?.emit("error", new Error("First failure"));
      vi.advanceTimersByTime(1000);
      stream.emit("resumeTokenChanged", { token: "stale" });
      stream.emit("change", insertOf());
      streams.at(-1)?.emit("error", new Error("Second failure"));
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(2);
      expect(pendingNotifications.notifyObservedJob).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(3);
      streams.at(-1)?.emit("resumeTokenChanged", { token: "confirmed" });
      streams.at(-1)?.emit("error", new Error("Failure after recovery"));
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(4);
    });

    it.each([
      { ending: "a stream that ended", closed: true, opened: 2 },
      { ending: "a stream that the driver resumed", closed: false, opened: 1 },
    ])("opens $opened cursors after a close event of $ending", ({ closed, opened }) => {
      vi.useFakeTimers();
      handler.setup();
      stream.closed = true;
      stream.emit("close");
      expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(false);
      vi.advanceTimersByTime(29_000);
      expect(streams).toHaveLength(1);
      stream.closed = closed;
      vi.advanceTimersByTime(2000);
      expect(streams).toHaveLength(opened);
      expect(ctx.emitHistory.map(({ event }) => event)).toStrictEqual(
        closed
          ? ["changestream:connected", "changestream:error", "changestream:connected"]
          : ["changestream:connected"],
      );
    });

    it("uses the stream again after the driver resumed it", () => {
      handler.setup();
      stream.emit("close");
      stream.emit("resumeTokenChanged", { token: "resumed" });
      expect(pendingNotifications.setChangeStreamActive.mock.calls).toStrictEqual([
        [true],
        [false],
        [true],
      ]);
    });

    it("gives the driver the full time to resume a stream again", () => {
      vi.useFakeTimers();
      handler.setup();
      stream.emit("close");
      vi.advanceTimersByTime(29_000);
      stream.closed = true;
      stream.emit("close");
      vi.advanceTimersByTime(29_000);
      expect(streams).toHaveLength(1);
    });

    it.each([
      { moment: "before the error", errors: 0 },
      { moment: "while the cursor closes", errors: 1 },
      { moment: "before the reconnect", errors: 1 },
    ])("does not reconnect if the scheduler stops $moment", ({ moment, errors }) => {
      vi.useFakeTimers();
      handler.setup();

      const stop = () => {
        ctx.isRunning.mockReturnValue(false);
      };

      if (moment === "before the error") {
        stop();
      } else if (moment === "while the cursor closes") {
        stream.close.mockImplementation(async () => {
          stop();
          await Promise.resolve();
        });
      }

      stream.emit("error", new Error("Connection lost"));
      stop();
      vi.advanceTimersByTime(8000);
      expect(streams).toHaveLength(1);
      expect(stream.close).toHaveBeenCalledTimes(errors);
      expect(ctx.emitHistory.map(({ event }) => event)).toStrictEqual([
        "changestream:connected",
        "changestream:error",
      ]);
    });
  });
  describe("close", () => {
    it.each([false, true])(
      "ignores errors that the stream reports while it closes and later (close rejects: %s)",
      async (rejects) => {
        const closed: PromiseWithResolvers<void> = Promise.withResolvers();
        stream.close.mockReturnValue(closed.promise);
        handler.setup();
        const closing = handler.close();
        stream.emit("error", new Error("Late error"));

        if (rejects) {
          closed.reject(new Error("Close failed"));
        } else {
          closed.resolve();
        }

        await closing;
        stream.emit("error", new Error("The driver could not resume the stream"));
        expect(ctx.emitHistory.map(({ event }) => event)).toStrictEqual([
          "changestream:connected",
          "changestream:closed",
        ]);
      },
    );

    it.each(["changestream:error", "changestream:closed"])(
      "preserves a replacement opened by the %s callback",
      async (restartEvent) => {
        vi.useFakeTimers();
        handler.setup();
        let restarted = false;
        vi.spyOn(ctx, "emit").mockImplementation((event, payload) => {
          ctx.emitHistory.push({ event, payload });

          if (event === restartEvent && !restarted) {
            restarted = true;
            void handler.close();
            handler.setup();
          }

          return true;
        });

        if (restartEvent === "changestream:error") {
          stream.emit("error", new Error("Restart"));
        } else {
          await handler.close();
        }

        await vi.advanceTimersByTimeAsync(1000);
        expect(streams).toHaveLength(2);
        expect(streams[1]?.close).not.toHaveBeenCalled();
        expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(true);
        streams[1]?.emit("change", insertOf("replacement"));
        expect(pendingNotifications.notifyObservedJob).toHaveBeenCalledOnce();
      },
    );

    it("does not report a closed stream while it waits for a reconnect", async () => {
      vi.useFakeTimers();
      handler.setup();
      stream.emit("error", new Error("Disconnected"));
      await handler.close();
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "changestream:closed" }),
      );
    });
  });
});
