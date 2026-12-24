import { EventEmitter } from "node:events";
import { fromPartial } from "@total-typescript/shoehorn";
import type { ChangeStream, Collection } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { ChangeStreamHandler } from "@/scheduler/services/change-stream-handler.js";
import { PendingNotificationRouter } from "@/scheduler/services/pending-notification-router.js";
import { createManualClock } from "@tests/setup/clock.js";
import { act, checkSequences, SEQUENCES_TIMEOUT } from "@tests/setup/random-sequences.js";

const TICK = 1000;

const prepareWakeup = async () => {
  const { clock, advance } = createManualClock(Date.UTC(2030, 0, 1));
  let running = false;
  let jobs: { name: string; nextRunAt: number }[] = [];
  let enqueued = 0;

  const router = new PendingNotificationRouter({
    clock,
    isRunning: () => running,
    // Longer than a sequence, so that a poll for all names cannot hide a lost wakeup.
    options: { pollInterval: 60_000, safetyPollInterval: 60_000 },
    dispatch: async (names) => {
      const now = clock.now();
      jobs = jobs.filter(
        ({ name, nextRunAt }) => nextRunAt > now || (names !== undefined && !names.has(name)),
      );

      // Only a poll for all names reads the future jobs again.
      if (names === undefined) {
        for (const { name, nextRunAt } of jobs) {
          router.notifyPendingJob(name, new Date(nextRunAt));
        }
      }

      await Promise.resolve();
    },
  });

  const enqueue = (delay: number) => {
    const nextRunAt = clock.now() + delay;
    const name = `work-${enqueued % 3}`;
    enqueued += 1;
    jobs.push({ name, nextRunAt });
    // A change event without a readable name wakes every worker.
    router.notifyPendingJob(name === "work-0" ? undefined : name, new Date(nextRunAt));
  };

  const isAnyDue = (after: number, until: number) =>
    jobs.some(({ nextRunAt }) => {
      const delay = nextRunAt - clock.now();

      return delay > after && delay <= until;
    });

  return await Promise.resolve({
    observe: async () =>
      await Promise.resolve({
        running,
        due: isAnyDue(-Infinity, 0),
        in_one: isAnyDue(0, TICK),
        in_two: isAnyDue(TICK, 2 * TICK),
        in_three: isAnyDue(2 * TICK, 3 * TICK),
        overdue: isAnyDue(-Infinity, -TICK),
      }),
    perform: {
      start: act("start", () => {
        running = true;
        router.start();
      }),
      stop: act("stop", () => {
        running = false;
        router.close();
      }),
      enqueueDue: act("enqueue_due", () => {
        enqueue(0);
      }),
      enqueueInOne: act("enqueue_in_one", () => {
        enqueue(0.5 * TICK);
      }),
      enqueueInTwo: act("enqueue_in_two", () => {
        enqueue(1.5 * TICK);
      }),
      enqueueInThree: act("enqueue_in_three", () => {
        enqueue(2.5 * TICK);
      }),
      tick: act("tick", () => {
        advance(TICK);
      }),
    },
    cleanup: async () => {
      await router.dispose();
    },
  });
};

const prepareChangeStream = async () => {
  const { clock, advance, pendingTimers } = createManualClock(0);
  const openStreams = new Set<EventEmitter>();
  let running = false;
  let supported = true;
  let active = false;
  let fallback = false;

  const watch = () => {
    if (!supported) {
      throw new Error("Change streams are not supported");
    }

    // oxlint-disable-next-line unicorn/prefer-event-target -- MongoDB cursors use Node EventEmitter delivery and error-listener semantics.
    const stream = new EventEmitter();
    openStreams.add(stream);

    return fromPartial<ChangeStream>(
      Object.assign(stream, {
        close: async () => {
          openStreams.delete(stream);
          await Promise.resolve();
        },
      }),
    );
  };

  const handler = new ChangeStreamHandler(
    {
      clock,
      collection: fromPartial<Collection>({ watch }),
      isRunning: () => running,
      emit: (event) => {
        fallback ||= event === "changestream:fallback";

        return true;
      },
    },
    {
      notifyPendingJob: () => {},
      setChangeStreamActive: (value) => {
        active = value;
      },
    },
  );

  const start = () => {
    running = true;
    fallback = false;
    handler.setup();
  };

  /** Let the driver report something. Returns false if there is no stream. */
  const report = (event: string, value?: Error) => {
    const [stream] = openStreams;
    stream?.emit(event, value);

    return stream !== undefined;
  };

  /** Let the wait for the next stream end. Returns false if nothing waits for one. */
  const reconnect = (serverSupportsStreams: boolean) => {
    const waiting = pendingTimers() > 0;
    supported = serverSupportsStreams;
    advance(4000);
    supported = true;

    return waiting;
  };

  return await Promise.resolve({
    observe: async () => {
      expect(openStreams.size).toBe(active ? 1 : 0);

      return await Promise.resolve({
        running,
        fallback,
        connected: active,
        waiting: pendingTimers() > 0,
      });
    },
    perform: {
      start: act("start", start),
      startUnsupported: act("start_unsupported", () => {
        supported = false;
        start();
        supported = true;
      }),
      answer: async () => await Promise.resolve(report("resumeTokenChanged") ? "answer" : null),
      /** Use up one more attempt. */
      proceed: async () => {
        if (!running) {
          start();

          return await Promise.resolve("start");
        }

        if (report("error", new Error("Disconnected"))) {
          return "disconnect";
        }

        return reconnect(true) ? "reconnect" : null;
      },
      reconnectUnsupported: async () =>
        await Promise.resolve(reconnect(false) ? "reconnect_unsupported" : null),
      stop: async () => {
        running = false;
        fallback = false;
        await handler.close();

        return "stop";
      },
    },
    cleanup: async () => {
      await handler.dispose();
    },
  });
};

describe("random call sequences", () => {
  it(
    "wakes for every job when it becomes due",
    async () => {
      await expect(
        checkSequences(
          "wakeup",
          {
            actions: [
              "start",
              "start",
              "stop",
              "enqueueDue",
              "enqueueInOne",
              "enqueueInTwo",
              "enqueueInThree",
              "tick",
              "tick",
              "tick",
            ],
            runs: 40,
          },
          prepareWakeup,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "keeps one change stream, waits for the next one or falls back to polling",
    async () => {
      await expect(
        checkSequences(
          "change_stream",
          {
            // Repeated names make sequences that use up all attempts more likely.
            actions: [
              "start",
              "startUnsupported",
              "answer",
              "answer",
              "answer",
              ...Array.from({ length: 12 }, () => "proceed" as const),
              "reconnectUnsupported",
              "stop",
            ],
            runs: 40,
          },
          prepareChangeStream,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );
});
