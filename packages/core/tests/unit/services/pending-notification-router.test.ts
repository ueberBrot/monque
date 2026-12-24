import { setImmediate as yieldImmediate } from "node:timers/promises";
import type { Mock } from "vite-plus/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { PendingNotificationRouter } from "@/scheduler/services/pending-notification-router.js";
import type { PendingWorkDispatch } from "@/scheduler/services/pending-notification-router.js";
import { MAX_TIMER_DELAY } from "@/scheduler/services/timers.js";
import { systemClock } from "@/scheduler/system-clock.js";
import { createMockContext } from "@tests/factories";
import { nativeAsyncMock } from "@tests/setup/native-async-mock.js";

type PollCallback = (targetNames?: ReadonlySet<string>) => Promise<void>;

describe(PendingNotificationRouter, () => {
  let ctx: ReturnType<typeof createMockContext>;
  let onPoll: Mock<PollCallback>;
  let router: PendingNotificationRouter;

  const createRouter = (
    dispatch: PendingWorkDispatch = async (names) => {
      await onPoll(names);
    },
    clock = systemClock,
  ) => {
    const { options, isRunning } = ctx;

    return new PendingNotificationRouter({ options, isRunning, clock, dispatch });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = createMockContext();
    onPoll = vi
      .fn<(targetNames?: ReadonlySet<string>) => Promise<void>>()
      .mockResolvedValue(undefined);
    router = createRouter();
  });
  afterEach(() => {
    router.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("routes immediate Job Names together and wakes once for the earliest future Job", () => {
    router.notifyPendingJob("email", new Date(Date.now() - 1000));
    router.notifyPendingJob("sms", new Date(Date.now() - 1000));
    router.notifyPendingJob("late", new Date(Date.now() + 10_000));
    router.notifyPendingJob("early", new Date(Date.now() + 3000));
    vi.advanceTimersByTime(150);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email", "sms"]));
    vi.advanceTimersByTime(3050);
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["early"]));
  });

  it("deduplicates repeated immediate notifications for the same Job Name", () => {
    const nextRunAt = new Date(Date.now() - 1000);
    router.notifyPendingJob("email", nextRunAt);
    router.notifyPendingJob("email", nextRunAt);
    vi.advanceTimersByTime(150);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email"]));
  });

  it("routes notifications received synchronously while the previous batch starts polling", () => {
    vi.mocked(onPoll).mockImplementationOnce(
      nativeAsyncMock<PollCallback>(() => {
        router.notifyRunnableJob("sms");
      }),
    );
    router.notifyRunnableJob("email");
    vi.advanceTimersByTime(100);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email"]));
    vi.advanceTimersByTime(100);
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["sms"]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("collects names across due deadlines without checking unrelated workers", () => {
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    router.notifyPendingJob("sms", new Date(Date.now() + 1100));
    router.notifyPendingJob("later", new Date(Date.now() + 5000));
    vi.advanceTimersByTime(1200);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email", "sms"]));
    vi.advanceTimersByTime(4000);
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["later"]));
  });

  it.each([false, true])("preserves unknown future names, unknown first: %s", (unknownFirst) => {
    const names = unknownFirst ? [undefined, "email"] : ["email", undefined];

    for (const name of names) {
      router.notifyPendingJob(name, new Date(Date.now() + 1000));
    }

    vi.advanceTimersByTime(1200);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("keeps a wakeup when too many names share one deadline, then restores targeting", () => {
    const runAt = new Date(Date.now() + 1000);

    for (let i = 0; i < 2000; i += 1) {
      router.notifyPendingJob(`worker-${i}`, runAt);
    }

    vi.advanceTimersByTime(1200);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    vi.advanceTimersByTime(1200);
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["email"]));
  });

  it("polls within a bounded window while notifications keep arriving", () => {
    for (let i = 0; i < 20; i += 1) {
      router.notifyRunnableJob(i % 2 === 0 ? "email" : "sms");
      vi.advanceTimersByTime(50);
    }

    expect(onPoll).toHaveBeenCalledTimes(10);
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["email", "sms"]));
  });

  it("does not route pending notifications when the scheduler is stopped", () => {
    vi.mocked(ctx.isRunning).mockReturnValue(false);
    router.notifyPendingJob("email", new Date(Date.now() - 1000));
    vi.advanceTimersByTime(150);
    expect(onPoll).not.toHaveBeenCalled();
  });

  it("does not route runnable notifications when the scheduler is stopped", () => {
    vi.mocked(ctx.isRunning).mockReturnValue(false);
    router.notifyRunnableJob("email");
    vi.advanceTimersByTime(150);
    expect(onPoll).not.toHaveBeenCalled();
  });

  it("routes runnable notifications without a Job Name as a full poll", () => {
    router.notifyRunnableJob();
    vi.advanceTimersByTime(150);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it.each([false, true])(
    "preserves a full poll in a mixed batch, unnamed first: %s",
    (unnamedFirst) => {
      const names = unnamedFirst ? [undefined, "email"] : ["email", undefined];

      for (const name of names) {
        router.notifyRunnableJob(name);
      }

      vi.advanceTimersByTime(100);
      expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
      router.notifyRunnableJob("sms");
      vi.advanceTimersByTime(100);
      expect(onPoll).toHaveBeenLastCalledWith(new Set(["sms"]));
    },
  );

  it("routes immediate pending notifications without a Job Name as a full poll", () => {
    router.notifyPendingJob(undefined, new Date(Date.now() - 1000));
    vi.advanceTimersByTime(150);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("allows close to be called repeatedly without polling", () => {
    router.notifyPendingJob("email", new Date(Date.now() - 1000));
    router.notifyPendingJob("late", new Date(Date.now() + 1000));
    router.notifyPendingJob("later", new Date(Date.now() + 2000));
    expect(() => {
      router.close();
      router.close();
      router.close();
    }).not.toThrow();
    vi.advanceTimersByTime(2500);
    expect(onPoll).not.toHaveBeenCalled();
    router.notifyPendingJob("new", new Date(Date.now() + 1000));
    vi.advanceTimersByTime(1250);
    expect({
      onPollMockCallsLength: onPoll.mock.calls.length,
      timerCount: vi.getTimerCount(),
    }).toStrictEqual({
      onPollMockCallsLength: 1,
      timerCount: 0,
    });
  });

  it("keeps the earliest future wakeup when a later pending Job is notified", () => {
    router.notifyPendingJob("early", new Date(Date.now() + 1000));
    router.notifyPendingJob("late", new Date(Date.now() + 10_000));
    vi.advanceTimersByTime(1250);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["early"]));
  });

  it.each([false, true])(
    "wakes for every future deadline, notified latest first: %s",
    (latestFirst) => {
      const deadlines = [1000, 5000, 9000];

      if (latestFirst) {
        deadlines.reverse();
      }

      for (const delay of deadlines) {
        const runAt = new Date(Date.now() + delay);
        router.notifyPendingJob("email", runAt);
        router.notifyPendingJob("email", runAt);
      }

      vi.advanceTimersByTime(1200);
      expect(onPoll).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(4000);
      expect(onPoll).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(4000);
      expect({
        onPollMockCallsLength: onPoll.mock.calls.length,
        timerCount: vi.getTimerCount(),
      }).toStrictEqual({
        onPollMockCallsLength: 3,
        timerCount: 0,
      });
    },
  );

  it("waits for a distant job without overflowing the timer or polling early", () => {
    const ninetyDays = 90 * 24 * 60 * 60 * 1000;
    router.notifyPendingJob("annual-report", new Date(Date.now() + ninetyDays));
    vi.advanceTimersByTime(ninetyDays - 1);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(201);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["annual-report"]));
  });

  it("follows the wall clock while it waits for a distant job", () => {
    const start = Date.now();
    router.notifyPendingJob("late", new Date(start + MAX_TIMER_DELAY + 60_000));
    vi.advanceTimersByTime(1000);
    vi.setSystemTime(start + 41_000);
    vi.advanceTimersByTime(MAX_TIMER_DELAY - 1000);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20_199);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["late"]));
  });

  it("wakes for other jobs when a stored date does not fit into JavaScript", () => {
    router.notifyPendingJob("never", new Date(Number.NaN));
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    vi.advanceTimersByTime(1200);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email"]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])(
    "bounds wakeup polls after repeated future rescheduling, latest first: %s",
    (latestFirst) => {
      const now = Date.now();

      for (let i = 0; i < 10_000; i += 1) {
        const delay = latestFirst ? 10_000_000 - i * 1000 : 1000 + i * 1000;
        router.notifyPendingJob("email", new Date(now + delay));
      }

      vi.advanceTimersByTime(1200);
      expect(onPoll).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(10_000_000);
      expect(onPoll.mock.calls.length).toBeLessThanOrEqual(1024);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each([false, true])(
    "discovers later jobs through full polling after wakeup saturation, stream active: %s",
    async (streamActive) => {
      const now = Date.now();
      const executedAt: number[] = [];
      const pendingRunTimes = [4500, 7000];
      vi.mocked(onPoll).mockImplementation(
        nativeAsyncMock<PollCallback>(() => {
          while (pendingRunTimes[0] !== undefined && pendingRunTimes[0] <= Date.now() - now) {
            pendingRunTimes.shift();
            executedAt.push(Date.now() - now);
          }
        }),
      );
      ctx.options.safetyPollInterval = 3000;
      router.setChangeStreamActive(streamActive);
      router.start();
      await vi.advanceTimersByTimeAsync(0);

      for (let i = 0; i < 10_000; i += 1) {
        router.notifyPendingJob("email", new Date(now + 1000 + i));
      }

      for (const runAt of pendingRunTimes) {
        router.notifyPendingJob("email", new Date(now + runAt));
      }

      await vi.advanceTimersByTimeAsync(9000);
      expect(executedAt).toStrictEqual(streamActive ? [6000, 9000] : [5000, 7000]);
    },
  );

  it("keeps full safety polls running during sustained targeted notifications", async () => {
    ctx.options.safetyPollInterval = 1000;
    router.setChangeStreamActive(true);
    router.start();
    await vi.advanceTimersByTimeAsync(0);

    for (let i = 0; i < 20; i += 1) {
      router.notifyRunnableJob("email");
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each notification must follow the preceding 500 ms of timer and Promise processing to model a sustained stream.
      await vi.advanceTimersByTimeAsync(500);
    }

    const fullPolls = vi.mocked(onPoll).mock.calls.filter(([names]) => names === undefined);
    expect(fullPolls).toHaveLength(11);
    expect(onPoll).toHaveBeenCalledWith(new Set(["email"]));
  });

  it("polls immediately on start and uses the fallback interval without streams", async () => {
    router.start();
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
    await vi.advanceTimersByTimeAsync(999);
    expect(onPoll).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(onPoll).toHaveBeenCalledTimes(2);
  });

  it("does not overflow the timer with the longest interval", async () => {
    ctx.options.pollInterval = MAX_TIMER_DELAY;
    const setTimer = vi.fn<typeof systemClock.setTimer>(() => () => {});
    // Adding the interval to this time and subtracting the time again does not give the interval.
    router = createRouter(undefined, { ...systemClock, monotonicNow: () => 10_000.004, setTimer });
    router.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(setTimer.mock.calls.map(([, delay]) => delay)).toStrictEqual([MAX_TIMER_DELAY]);
  });

  it("uses the safety interval while streams are available", async () => {
    router.setChangeStreamActive(true);
    router.start();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(onPoll).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(onPoll).toHaveBeenCalledTimes(2);
  });

  it("keeps polling after polls reject, and leaves each rejection to Node.js", async () => {
    const rejections: unknown[] = [];

    const onUnhandledRejection: NodeJS.UnhandledRejectionListener = (error) => {
      rejections.push(error);
    };

    const errors = ["full", "batch", "wakeup"].map((poll) => new Error(`${poll} poll failed`));

    for (const error of errors) {
      onPoll.mockRejectedValueOnce(error);
    }

    process.on("unhandledRejection", onUnhandledRejection);

    try {
      router.start();
      router.notifyRunnableJob("email");
      router.notifyPendingJob("sms", new Date(Date.now() + 100));
      router.notifyPendingJob("push", new Date(Date.now() + 500));
      await vi.advanceTimersByTimeAsync(1000);
      await yieldImmediate();
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }

    expect(rejections).toStrictEqual(errors);
    expect(onPoll.mock.calls).toStrictEqual([
      [undefined],
      [new Set(["email"])],
      [new Set(["sms"])],
      [new Set(["push"])],
      [undefined],
    ]);
  });

  it("closes all scheduling timers even while the initial poll is in flight", async () => {
    const pending: PromiseWithResolvers<void> = Promise.withResolvers();
    vi.mocked(onPoll).mockReturnValueOnce(pending.promise);
    router.start();
    router.notifyRunnableJob("email");
    router.notifyPendingJob("future", new Date(Date.now() + 2000));
    router.close();
    pending.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect({
      onPollMockCallsLength: onPoll.mock.calls.length,
      timerCount: vi.getTimerCount(),
    }).toStrictEqual({
      onPollMockCallsLength: 1,
      timerCount: 0,
    });
  });

  it("starts only once and can restart after closing", async () => {
    router.start();
    router.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onPoll).toHaveBeenCalledTimes(2);
    router.close();
    router.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onPoll).toHaveBeenCalledTimes(4);
  });

  it.each([
    { correction: -500, pollsAt: 1700 },
    { correction: 2000, pollsAt: 1200 },
  ])(
    "checks wakeup deadlines again after a wall-clock correction of $correction ms",
    ({ correction, pollsAt }) => {
      let offset = 0;
      const wakeups: number[] = [];
      onPoll.mockImplementation(async (names) => {
        if (names?.has("email") === true) {
          wakeups.push(performance.now() - startedAt);
        }

        await Promise.resolve();
      });
      const now = () => systemClock.now() + offset;
      const startedAt = performance.now();
      router = createRouter(undefined, { ...systemClock, now });
      router.notifyPendingJob("email", new Date(now() + 1000));
      offset = correction;
      vi.advanceTimersByTime(3000);
      expect(wakeups).toStrictEqual([pollsAt]);
    },
  );

  it.each([false, true])(
    "keeps full polling on elapsed time after a backward clock correction, stream active: %s",
    async (streamActive) => {
      let offset = 60_000;
      ctx.options.pollInterval = 1000;
      ctx.options.safetyPollInterval = 3000;
      const interval = streamActive ? 3000 : 1000;
      router = createRouter(undefined, { ...systemClock, now: () => systemClock.now() + offset });
      router.setChangeStreamActive(streamActive);
      router.start();
      offset = 0;
      await vi.advanceTimersByTimeAsync(interval - 1);
      expect(onPoll).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(onPoll).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(interval);
      expect(onPoll).toHaveBeenCalledTimes(3);
    },
  );

  it("does not postpone the next full poll when a stream connects", async () => {
    router.start();
    await vi.advanceTimersByTimeAsync(500);
    router.setChangeStreamActive(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(onPoll).toHaveBeenCalledTimes(2);
  });

  it("polls soon after a disconnect, even if the wall clock moved forward", async () => {
    let offset = 0;
    router = createRouter(undefined, { ...systemClock, now: () => systemClock.now() + offset });
    router.setChangeStreamActive(true);
    router.start();
    await vi.advanceTimersByTimeAsync(0);
    offset = 3_600_000;
    router.setChangeStreamActive(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onPoll).toHaveBeenCalledTimes(2);
  });

  it("leaves no timer when a wakeup poll closes the router", () => {
    router = createRouter(async () => {
      router.close();
      await Promise.resolve();
    });
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    router.notifyPendingJob("sms", new Date(Date.now() + 5000));
    vi.advanceTimersByTime(1200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts the polls of a closed run, but not those of the next run", () => {
    const signals: AbortSignal[] = [];
    router = createRouter(async (_names, signal) => {
      signals.push(signal);
      await Promise.resolve();
    });
    router.start();
    router.close();
    router.start();
    expect(signals.map(({ aborted }) => aborted)).toStrictEqual([true, false]);
  });

  it("waits for the polls of every run before it is disposed", async () => {
    const first = Promise.withResolvers<undefined>();
    const second = Promise.withResolvers<undefined>();
    onPoll.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const onDisposed = vi.fn<() => void>();
    router.start();
    router.close();
    router.start();
    const disposal = router.dispose().then(onDisposed);
    second.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(onDisposed).not.toHaveBeenCalled();
    first.resolve(undefined);
    await disposal;
    router.start();
    router.notifyRunnableJob("email");
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
