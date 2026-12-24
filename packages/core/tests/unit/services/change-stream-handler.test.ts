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
    close: vi.fn<MockFunction<ChangeStream["close"]>>().mockReturnValue(closing),
  });

const insertOf = (name?: string) => ({
  operationType: "insert",
  fullDocument: { status: JobStatus.PENDING, ...(name !== undefined && { name }) },
});

const recordingSink = () => ({
  notifyPendingJob: vi.fn<PendingNotificationSink["notifyPendingJob"]>(),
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
      errors: replacement?.listenerCount("error"),
    }).toStrictEqual({ closures: 1, changes: 0, tokens: 0, errors: 0 });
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
    expect(stream.listenerCount("error")).toBe(0);
  });

  it("closes the cursor even if removing a listener fails", async () => {
    handler.setup();
    stream.on("removeListener", () => {
      throw new Error("Listener failed");
    });
    await handler.dispose();
    expect(stream.close).toHaveBeenCalledOnce();
  });

  it("closes a cursor that arrives after it is disposed", async () => {
    let disposal: Promise<void> | undefined;
    ctx.mockCollection.watch.mockImplementationOnce(() => {
      disposal = handler.dispose();

      return fromPartial<ChangeStream>(stream);
    });
    handler.setup();
    await disposal;
    expect(stream.close).toHaveBeenCalledOnce();
    expect(stream.eventNames()).toStrictEqual([]);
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
    expect(streams.map((cursor) => cursor.listenerCount("error"))).toStrictEqual([0, 0]);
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

    it("reconnects when a cursor reports an error as soon as it starts", () => {
      vi.useFakeTimers();
      const error = new Error("Not a replica set");
      stream.on("newListener", (event) => {
        if (event === "change") {
          stream.emit("error", error);
        }
      });
      handler.setup();
      expect(ctx.emitHistory).toStrictEqual([{ event: "changestream:error", payload: { error } }]);
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(2);
    });

    it("does not retain a listener registered during synchronous cursor replacement", async () => {
      let replaced = false;
      stream.on("newListener", (event) => {
        if (event === "change" && !replaced) {
          replaced = true;
          handler.setup();
        }
      });
      handler.setup();
      await Promise.resolve();
      expect(stream.close).toHaveBeenCalledOnce();
      expect(stream.listenerCount("change")).toBe(0);
      expect(
        ctx.emitHistory.filter(({ event }) => event === "changestream:connected"),
      ).toHaveLength(1);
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
      expect(pendingNotifications.notifyPendingJob).not.toHaveBeenCalled();
      expect(streams[1]?.close).not.toHaveBeenCalled();
    });

    it.each(["changestream:connected", "changestream:fallback"])(
      "preserves a replacement opened by the %s callback after failed setup",
      async (replacementEvent) => {
        vi.useFakeTimers();
        const connectedError = new Error("Connected listener failed");
        let connected = 0;
        vi.spyOn(ctx, "emit").mockImplementation((event, payload) => {
          ctx.emitHistory.push({ event, payload });

          if (event === "changestream:connected") {
            connected += 1;
          }

          if (event === "changestream:connected" && connected === 1) {
            if (replacementEvent === event) {
              handler.setup();
            }

            throw connectedError;
          }

          if (event === "changestream:fallback" && replacementEvent === event) {
            handler.setup();
          }

          return true;
        });
        handler.setup();
        const [, replacement] = streams;

        if (replacement === undefined) {
          throw new Error("Expected the replacement cursor to be opened");
        }

        stream.emit("change", insertOf("failed-stream"));
        replacement.emit("change", insertOf("replacement"));
        expect(pendingNotifications.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(
          "replacement",
        );
        expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(true);
        expect({
          streamCloseMockCallsLength: stream.close.mock.calls.length,
          replacementCloseMockCallsLength: replacement.close.mock.calls.length,
        }).toStrictEqual({
          streamCloseMockCallsLength: 1,
          replacementCloseMockCallsLength: 0,
        });
        await handler.close();
        expect(replacement.close).toHaveBeenCalledOnce();
        expect(ctx.emitHistory).toContainEqual({
          event: "changestream:closed",
          payload: undefined,
        });
      },
    );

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

    it("closes a cursor when its connected listener throws and stops its notifications", async () => {
      vi.useFakeTimers();
      const connectedError = new Error("Connected listener failed");
      vi.spyOn(ctx, "emit").mockImplementation((event, payload) => {
        if (event === "changestream:connected") {
          throw connectedError;
        }

        ctx.emitHistory.push({ event, payload });

        return true;
      });
      handler.setup();
      expect(ctx.emitHistory).toContainEqual({
        event: "changestream:fallback",
        payload: { reason: connectedError.message },
      });
      stream.emit("change", insertOf("failed-stream"));
      await vi.advanceTimersByTimeAsync(150);
      expect({
        notifications: pendingNotifications.notifyPendingJob.mock.calls.length,
        streamCloseMockCallsLength: stream.close.mock.calls.length,
      }).toStrictEqual({
        notifications: 0,
        streamCloseMockCallsLength: 1,
      });
      expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(false);
      await handler.close();
      expect(stream.close).toHaveBeenCalledOnce();
      expect(ctx.emitHistory.map(({ event }) => event)).toStrictEqual(["changestream:fallback"]);
    });

    it("opens no stream while the scheduler is stopped", () => {
      vi.spyOn(ctx, "isRunning").mockReturnValue(false);
      handler.setup();
      expect(ctx.mockCollection.watch).not.toHaveBeenCalled();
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

    it("watches new jobs, and updates that can make a job due or free a slot", () => {
      handler.setup();
      expect(ctx.mockCollection.watch).toHaveBeenCalledWith(
        [
          {
            $match: {
              $or: [
                { operationType: "insert" },
                {
                  operationType: "update",
                  $or: [
                    {
                      "updateDescription.updatedFields.status": {
                        $in: [JobStatus.PENDING, JobStatus.COMPLETED, JobStatus.FAILED],
                      },
                    },
                    { "updateDescription.updatedFields.nextRunAt": { $exists: true } },
                    { "updateDescription.updatedFields.priority": { $exists: true } },
                  ],
                },
              ],
            },
          },
          {
            $project: {
              _id: 1,
              operationType: 1,
              "fullDocument.name": 1,
              "fullDocument.status": 1,
              "fullDocument.nextRunAt": 1,
              "updateDescription.updatedFields.status": 1,
              "updateDescription.updatedFields.nextRunAt": 1,
            },
          },
        ],
        { fullDocument: "updateLookup" },
      );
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
    const future = new Date(8_640_000_000_000_000);

    it.each([
      {
        label: "named insert",
        event: { operationType: "insert", fullDocument: { name: "email", nextRunAt: due } },
        name: "email",
        date: due,
      },
      {
        label: "insert without date",
        event: { operationType: "insert", fullDocument: { name: "email" } },
        name: "email",
      },
      {
        label: "insert without name",
        event: { operationType: "insert", fullDocument: { nextRunAt: due } },
      },
      {
        label: "pending update without metadata",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { status: JobStatus.PENDING } },
          fullDocument: { status: JobStatus.PENDING },
        },
      },
      {
        label: "pending update with metadata",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { status: JobStatus.PENDING } },
          fullDocument: { status: JobStatus.PENDING, name: "retry", nextRunAt: due },
        },
        name: "retry",
        date: due,
      },
      {
        label: "nextRunAt update",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { nextRunAt: due } },
          fullDocument: { status: JobStatus.PENDING, name: "retry", nextRunAt: due },
        },
        name: "retry",
        date: due,
      },
      {
        label: "future insert",
        event: { operationType: "insert", fullDocument: { name: "scheduled", nextRunAt: future } },
        name: "scheduled",
        date: future,
      },
      {
        label: "completed update",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { status: JobStatus.COMPLETED } },
          fullDocument: { status: JobStatus.COMPLETED, name: "email", nextRunAt: future },
        },
        name: "email",
      },
      {
        label: "failed update",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { status: JobStatus.FAILED } },
          fullDocument: { status: JobStatus.FAILED, name: "sms", nextRunAt: due },
        },
        name: "sms",
      },
      {
        label: "unnamed completed update",
        event: {
          operationType: "update",
          updateDescription: { updatedFields: { status: JobStatus.COMPLETED } },
          fullDocument: { status: JobStatus.COMPLETED },
        },
      },
    ])("forwards $label synchronously", ({ event, name, date }) => {
      handler.setup();
      stream.emit("change", event);
      expect(pendingNotifications.notifyPendingJob.mock.calls).toStrictEqual([
        date ? [name, date] : [name],
      ]);
    });

    it.each(["stopped", "processing"])(
      "filters %s events before notification delivery",
      (state) => {
        handler.setup();

        if (state === "stopped") {
          vi.mocked(ctx.isRunning).mockReturnValue(false);
        }

        stream.emit(
          "change",
          state === "stopped"
            ? { operationType: "insert", fullDocument: { name: "email", nextRunAt: due } }
            : {
                operationType: "update",
                updateDescription: { updatedFields: { status: JobStatus.PROCESSING } },
                fullDocument: { status: JobStatus.PROCESSING, name: "email", nextRunAt: due },
              },
        );
        expect(pendingNotifications.notifyPendingJob).not.toHaveBeenCalled();
      },
    );
  });
  describe("cursor errors", () => {
    it("preserves a synchronous error listener throw without scheduling a reconnect", () => {
      vi.useFakeTimers();
      handler.setup();
      const nativeError = new Error("Native cursor failure");
      const listenerError = new Error("Application listener failure");

      const emit = vi.spyOn(ctx, "emit").mockImplementation((event) => {
        if (event === "changestream:error") {
          throw listenerError;
        }

        return true;
      });

      let escaped: unknown;

      try {
        stream.emit("error", nativeError);
      } catch (error) {
        escaped = error;
      }

      expect(escaped).toBe(listenerError);
      expect(emit).toHaveBeenCalledWith("changestream:error", { error: nativeError });
      vi.advanceTimersByTime(8000);
      expect(stream.close).not.toHaveBeenCalled();
      expect(streams).toHaveLength(1);
    });

    it("lets a throwing fallback listener escape the reconnect timer callback", () => {
      vi.useFakeTimers();
      const listenerError = new Error("Fallback listener failed");
      handler.setup();
      vi.mocked(ctx.mockCollection.watch).mockImplementationOnce(() => {
        throw new Error("Reconnect failed");
      });
      const emit = ctx.emit.getMockImplementation();

      if (emit === undefined) {
        throw new Error("Expected the context event recorder");
      }

      vi.spyOn(ctx, "emit").mockImplementation((event, payload) => {
        const emitted = emit(event, payload);

        if (event === "changestream:fallback") {
          throw listenerError;
        }

        return emitted;
      });
      stream.emit("error", new Error("Disconnected"));
      let escaped: unknown;

      try {
        vi.advanceTimersByTime(1000);
      } catch (error) {
        escaped = error;
      }

      expect({
        escaped: Object.is(escaped, listenerError),
        emitHistoryFilterEventEventChangestreamFallbackLength: ctx.emitHistory.filter(
          ({ event }) => event === "changestream:fallback",
        ).length,
      }).toStrictEqual({
        escaped: true,
        emitHistoryFilterEventEventChangestreamFallbackLength: 1,
      });
    });

    it("resets backoff only after a successful server response", async () => {
      vi.useFakeTimers();
      handler.setup();
      streams.at(-1)?.emit("error", new Error("First failure"));
      vi.advanceTimersByTime(1000);
      stream.emit("resumeTokenChanged", { token: "stale" });
      stream.emit("change", insertOf());
      streams.at(-1)?.emit("error", new Error("Second failure"));
      vi.advanceTimersByTime(1000);
      expect({
        streamsLength: streams.length,
        notifications: pendingNotifications.notifyPendingJob.mock.calls.length,
      }).toStrictEqual({
        streamsLength: 2,
        notifications: 0,
      });
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(3);
      streams.at(-1)?.emit("resumeTokenChanged", { token: "confirmed" });
      streams.at(-1)?.emit("error", new Error("Failure after recovery"));
      vi.advanceTimersByTime(1000);
      expect(streams).toHaveLength(4);
      await handler.close();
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
      "keeps a fenced error listener until native close settles (rejects: %s)",
      async (rejects) => {
        const closed: PromiseWithResolvers<void> = Promise.withResolvers();
        stream.close.mockReturnValue(closed.promise);
        const foreignChange = vi.fn<() => void>();
        const foreignToken = vi.fn<() => void>();
        const foreignError = vi.fn<() => void>();
        stream.on("change", foreignChange);
        stream.on("resumeTokenChanged", foreignToken);
        stream.on("error", foreignError);
        handler.setup();
        const closing = handler.close();

        try {
          expect({
            changes: stream.listeners("change"),
            tokens: stream.listeners("resumeTokenChanged"),
            errors: stream.listenerCount("error"),
          }).toStrictEqual({ changes: [foreignChange], tokens: [foreignToken], errors: 2 });
          ctx.emitHistory.length = 0;
          stream.emit("error", new Error("Late native close error"));
          expect(foreignError).toHaveBeenCalledOnce();
          expect(ctx.emitHistory).toStrictEqual([]);
        } finally {
          if (rejects) {
            closed.reject(new Error("Native close rejected"));
          } else {
            closed.resolve();
          }

          await closing;
        }

        expect({
          changes: stream.listeners("change"),
          tokens: stream.listeners("resumeTokenChanged"),
          errors: stream.listeners("error"),
          closures: stream.close.mock.calls.length,
        }).toStrictEqual({
          changes: [foreignChange],
          tokens: [foreignToken],
          errors: [foreignError],
          closures: 1,
        });
      },
    );

    it("clears the native reconnect timer immediately and detaches all owned listeners", async () => {
      vi.useFakeTimers();
      handler.setup();
      stream.emit("error", new Error("Disconnected"));
      expect(vi.getTimerCount()).toBe(1);
      const closing = handler.close();
      expect(vi.getTimerCount()).toBe(0);
      await closing;
      expect({
        changes: stream.listenerCount("change"),
        tokens: stream.listenerCount("resumeTokenChanged"),
        errors: stream.listenerCount("error"),
      }).toStrictEqual({ changes: 0, tokens: 0, errors: 0 });
      await vi.advanceTimersByTimeAsync(8000);
      expect(streams).toHaveLength(1);
    });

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
        expect(ctx.mockCollection.watch).toHaveBeenCalledTimes(2);
        const [, replacement] = streams;

        if (replacement === undefined) {
          throw new Error("Expected the replacement cursor to be opened");
        }

        expect(replacement.close).not.toHaveBeenCalled();
        expect(pendingNotifications.setChangeStreamActive).toHaveBeenLastCalledWith(true);
        replacement.emit("change", insertOf("replacement"));
        expect(pendingNotifications.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(
          "replacement",
        );
      },
    );

    it("preserves replacement backoff when an earlier close completes", async () => {
      vi.useFakeTimers();
      const closed: PromiseWithResolvers<void> = Promise.withResolvers();

      const replacementStreams = Array.from({ length: 5 }, (_, index) =>
        createStream(index === 0 ? closed.promise : Promise.resolve()),
      );

      const replacementAt = (index: number) => {
        const cursor = replacementStreams[index];

        if (cursor === undefined) {
          throw new Error(`Expected replacement cursor ${index}`);
        }

        return cursor;
      };

      const watch = vi.spyOn(ctx.mockCollection, "watch");

      for (const replacementStream of replacementStreams) {
        watch.mockReturnValueOnce(fromPartial<ChangeStream>(replacementStream));
      }

      handler.setup();
      const closing = handler.close();

      try {
        handler.setup();
        replacementAt(1).emit("error", new Error("First replacement failure"));
        closed.resolve();
        await closing;
        await vi.advanceTimersByTimeAsync(1000);
        expect(watch).toHaveBeenCalledTimes(3);
        replacementAt(2).emit("error", new Error("Second replacement failure"));
        await vi.advanceTimersByTimeAsync(1999);
        expect(watch).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(1);
        expect(watch).toHaveBeenCalledTimes(4);
        replacementAt(3).emit("error", new Error("Third replacement failure"));
        await vi.advanceTimersByTimeAsync(4000);
        replacementAt(4).emit("error", new Error("Fourth replacement failure"));
        await vi.advanceTimersByTimeAsync(8000);
        expect(watch).toHaveBeenCalledTimes(5);
        expect(ctx.emitHistory).toContainEqual(
          objectContainingMatcher({
            event: "changestream:fallback",
            payload: { reason: "Exhausted 3 reconnection attempts: Fourth replacement failure" },
          }),
        );
      } finally {
        closed.resolve();
        await closing;
        await handler.close();
      }
    });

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
