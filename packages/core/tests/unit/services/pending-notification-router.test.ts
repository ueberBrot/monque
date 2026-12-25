import type { Mock } from "vite-plus/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { PendingNotificationRouter } from "@/scheduler/services/pending-notification-router.js";
import type { PendingWorkDispatch } from "@/scheduler/services/pending-notification-router.js";
import { systemClock } from "@/scheduler/system-clock.js";
import { MAX_TIMER_DELAY } from "@/scheduler/timers.js";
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

  it("polls at once for a due job, and wakes for the earliest future one", () => {
    router.notifyPendingJob("email", new Date(Date.now() - 1000));
    router.notifyPendingJob("late", new Date(Date.now() + 10_000));
    router.notifyPendingJob("early", new Date(Date.now() + 3000));
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["email"])]]);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(2999);
    expect(onPoll).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["email"])], [new Set(["early"])]]);
  });

  it("polls at once for an observed job, and then collects the next ones for a moment", () => {
    onPoll.mockImplementationOnce(
      nativeAsyncMock<PollCallback>(() => {
        router.notifyObservedJob("sms");
      }),
    );
    router.notifyObservedJob("email");
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["email"])]]);
    router.notifyObservedJob("push");
    vi.advanceTimersByTime(100);
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["email"])], [new Set(["sms", "push"])]]);
    expect(vi.getTimerCount()).toBe(0);
    router.notifyObservedJob("email");
    expect(onPoll).toHaveBeenCalledTimes(3);
  });

  it("limits the polls for observed jobs, however many arrive", () => {
    for (let i = 0; i < 200; i += 1) {
      router.notifyObservedJob("email");
      vi.advanceTimersByTime(1);
    }

    // One at once, and one for each interval of 20 ms.
    expect(onPoll).toHaveBeenCalledTimes(11);
  });

  it("ignores notifications while the scheduler is stopped", () => {
    vi.mocked(ctx.isRunning).mockReturnValue(false);
    router.notifyPendingJob("email");
    vi.advanceTimersByTime(150);
    expect(onPoll).not.toHaveBeenCalled();
  });

  it.each([
    { order: "first", names: ["push", undefined, "email"] },
    { order: "last", names: ["push", "email", undefined] },
  ])("polls for all names after an observed job without a name, $order", ({ names }) => {
    for (const name of names) {
      router.notifyObservedJob(name);
    }

    vi.advanceTimersByTime(100);
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["push"])], [undefined]]);
    router.notifyObservedJob("sms");
    expect(onPoll).toHaveBeenLastCalledWith(new Set(["sms"]));
  });

  it("does not poll any more after it closes, and can wait again", () => {
    router.notifyObservedJob("email");
    router.notifyObservedJob("sms");
    router.notifyPendingJob("late", new Date(Date.now() + 1000));
    router.close();
    router.close();
    expect(vi.getTimerCount()).toBe(0);
    router.notifyPendingJob("new", new Date(Date.now() + 1000));
    vi.advanceTimersByTime(1000);
    expect(onPoll.mock.calls).toStrictEqual([[new Set(["email"])], [new Set(["new"])]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for a job that is further away than the longest timer, and follows the wall clock", () => {
    const start = Date.now();
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    router.notifyPendingJob("late", new Date(start + MAX_TIMER_DELAY + 60_000));
    expect(setTimer.mock.calls.map(([, delay]) => delay)).toStrictEqual([MAX_TIMER_DELAY]);
    vi.advanceTimersByTime(1000);
    vi.setSystemTime(start + 41_000);
    vi.advanceTimersByTime(MAX_TIMER_DELAY - 1000);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(19_999);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["late"]));
  });

  it("wakes for other jobs when a stored date does not fit into JavaScript", () => {
    router.notifyPendingJob("never", new Date(Number.NaN));
    router.notifyPendingJob("email", new Date(Date.now() + 1000));
    vi.advanceTimersByTime(1000);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email"]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps full safety polls running during sustained targeted notifications", async () => {
    ctx.options.safetyPollInterval = 1000;
    router.setChangeStreamActive(true);
    router.start();
    await vi.advanceTimersByTimeAsync(0);

    for (let i = 0; i < 6; i += 1) {
      router.notifyPendingJob("email");
      // oxlint-disable-next-line eslint/no-await-in-loop -- Each notification must follow the preceding 500 ms of timer and Promise processing to model a sustained stream.
      await vi.advanceTimersByTimeAsync(500);
    }

    const fullPolls = vi.mocked(onPoll).mock.calls.filter(([names]) => names === undefined);
    expect(fullPolls).toHaveLength(4);
    expect(onPoll).toHaveBeenCalledWith(new Set(["email"]));
  });

  it.each([
    { streamActive: false, interval: 1000 },
    { streamActive: true, interval: 3000 },
  ])(
    "polls at once and then every $interval ms, even if the wall clock moves back (stream: $streamActive)",
    async ({ streamActive, interval }) => {
      let offset = 60_000;
      ctx.options.safetyPollInterval = 3000;
      router = createRouter(undefined, { ...systemClock, now: () => systemClock.now() + offset });
      router.setChangeStreamActive(streamActive);
      router.start();
      expect(onPoll).toHaveBeenCalledExactlyOnceWith(undefined);
      offset = 0;
      await vi.advanceTimersByTimeAsync(interval - 1);
      expect(onPoll).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(onPoll).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(interval);
      expect(onPoll).toHaveBeenCalledTimes(3);
    },
  );

  it("does not overflow the timer with the longest interval", async () => {
    ctx.options.pollInterval = MAX_TIMER_DELAY;
    const setTimer = vi.fn<typeof systemClock.setTimer>(() => () => {});
    // Adding the interval to this time and subtracting the time again does not give the interval.
    router = createRouter(undefined, { ...systemClock, monotonicNow: () => 10_000.004, setTimer });
    router.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(setTimer.mock.calls.map(([, delay]) => delay)).toStrictEqual([MAX_TIMER_DELAY]);
  });

  it("closes all scheduling timers even while the initial poll is in flight", async () => {
    const pending: PromiseWithResolvers<void> = Promise.withResolvers();
    vi.mocked(onPoll).mockReturnValueOnce(pending.promise);
    router.start();
    router.notifyPendingJob("email");
    router.notifyPendingJob("future", new Date(Date.now() + 2000));
    router.close();
    pending.resolve();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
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

  it("waits longer if the wall clock moves back before a job is due", () => {
    let offset = 0;
    const now = () => systemClock.now() + offset;
    router = createRouter(undefined, { ...systemClock, now });
    router.notifyPendingJob("email", new Date(now() + 1000));
    offset = -500;
    vi.advanceTimersByTime(1499);
    expect(onPoll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPoll).toHaveBeenCalledExactlyOnceWith(new Set(["email"]));
  });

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
    vi.advanceTimersByTime(1000);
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
    router.notifyPendingJob("email");
    expect(onPoll).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
