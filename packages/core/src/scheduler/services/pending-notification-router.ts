import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { catch as catchFailure } from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as Scope from "effect/Scope";

import type { MonqueEventMap } from "@/events";
import { toError } from "@/shared";

import { observeBackgroundFailure, observeTimerFailure } from "../effects.js";
import type { ResolvedMonqueOptions } from "./types.js";

interface NotificationDependencies {
  readonly isRunning: () => boolean;
  readonly emit: <K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]) => boolean;
  readonly options: Pick<ResolvedMonqueOptions, "pollInterval" | "safetyPollInterval">;
}

/** The admission owner must recheck isCurrent after waits and before dispatch. */
export type PendingWorkDispatch = (
  targetNames?: ReadonlySet<string>,
  isCurrent?: () => boolean,
) => Effect.Effect<void, unknown>;

/** Notification delivery is synchronous; stream closure changes availability, not routing. */
export type PendingNotificationSink = Pick<
  PendingNotificationRouter,
  "notifyPendingJob" | "notifyRunnableJob" | "setChangeStreamActive"
>;

const makeTimers = Effect.gen(function* makeNotificationTimers() {
  // Closing an uninterruptible Claim handoff must not delay timer cleanup.
  const scope = yield* Scope.make("parallel");

  const handles = yield* Effect.all({
    polls: FiberSet.make<Effect.Success<typeof Effect.void>, never>(),
    batch: FiberHandle.make<Effect.Success<typeof Effect.void>, never>(),
    wakeup: FiberHandle.make<Effect.Success<typeof Effect.void>, never>(),
    fullPoll: FiberHandle.make<Effect.Success<typeof Effect.void>, never>(),
  }).pipe(Scope.provide(scope));

  return { scope, ...handles };
});

type Timers = Effect.Success<typeof makeTimers>;

/** Minimum poll interval floor to prevent tight loops (ms) */
const MIN_POLL_INTERVAL = 100;

/** Grace period after nextRunAt before scheduling a wakeup poll (ms) */
const POLL_GRACE_PERIOD = 200;

/** Node turns delays beyond this signed 32-bit limit into a 1 ms timer. */
const MAX_TIMER_DELAY = 2_147_483_647;
const MAX_WAKEUP_DEADLINES = 1024;
const MAX_WAKEUP_NAMES = 1024;

interface WakeupDeadline {
  time: number;
  /** Missing names require full discovery at this deadline. */
  targetNames: Set<string> | undefined;
}

/**
 * Owns Pending Notification scheduling, future wakeups, and full discovery deadlines.
 *
 * This module owns the local routing rules shared by MongoDB change streams and
 * local writes. The change stream adapter only decides when a Job became relevant.
 */
export class PendingNotificationRouter {
  /** Batch timer for immediate Pending Notifications */
  private batchPending = false;
  private disposed = false;
  /** Job names collected during the current batch window for targeted polling */
  private readonly pendingTargetNames = new Set<string>();
  private fullBatchPollRequested = false;
  /** Time of the currently scheduled wakeup */
  private wakeupTime: Date | null = null;
  private readonly wakeups: WakeupDeadline[] = [];
  private wakeupNameCount = 0;
  private fullPollDueAt: bigint | null = null;
  private changeStreamActive = false;
  private started = false;
  private timers: Timers | undefined;
  private readonly closings = new Set<Fiber.Fiber<void>>();
  /** Notifications can arrive synchronously before the first full poll. */
  private currentTimers(): Timers {
    this.timers ??= Effect.runSync(makeTimers);

    return this.timers;
  }
  /** Start full discovery, followed by fallback or safety polling. */
  start(): void {
    if (this.disposed || this.started || !this.ctx.isRunning()) {
      return;
    }

    this.started = true;
    const timers = this.currentTimers();
    this.runFork(this.forkPoll(timers, this.pollAndScheduleNext(timers)));
  }
  /** Stream availability can shorten, but never postpone, full discovery. */
  setChangeStreamActive(active: boolean): void {
    if (this.disposed) {
      return;
    }

    this.changeStreamActive = active;
    this.scheduleFullPoll();
  }
  private readonly ctx: NotificationDependencies;
  private readonly onPoll: PendingWorkDispatch;
  private readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>;
  private readonly clock: Clock.Clock;
  constructor(
    ctx: NotificationDependencies,
    onPoll: PendingWorkDispatch,
    runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E> = Effect.runFork,
    clock: Clock.Clock = Effect.runSync(Clock.Clock),
  ) {
    this.ctx = ctx;
    this.onPoll = onPoll;
    this.runFork = runFork;
    this.clock = clock;
  }
  notifyPendingJob(jobName: string | undefined, nextRunAt: Date): void {
    if (this.disposed || !this.ctx.isRunning()) {
      return;
    }

    if (nextRunAt.getTime() > this.clock.currentTimeMillisUnsafe()) {
      this.scheduleWakeup(jobName, nextRunAt);

      return;
    }

    this.notifyRunnableJob(jobName);
  }
  notifyRunnableJob(jobName?: string): void {
    if (this.disposed || !this.ctx.isRunning()) {
      return;
    }

    if (jobName !== undefined && jobName) {
      this.pendingTargetNames.add(jobName);
    } else {
      this.fullBatchPollRequested = true;
    }

    this.scheduleBatchPoll();
  }
  /** Stops new polls without waiting. A claim that was sent still ends in a job or a release. */
  close(): void {
    const closing = this.runFork(this.closeRun());
    this.closings.add(closing);
    closing.addObserver(() => {
      this.closings.delete(closing);
    });
  }
  /** Also waits for the claims of every earlier close, because the database can close next. */
  readonly dispose = Effect.suspend(() => {
    this.disposed = true;
    this.close();

    return Fiber.awaitAll(this.closings);
  });
  private closeRun(): Effect.Effect<void> {
    const { timers } = this;
    this.timers = undefined;
    this.started = false;
    this.fullPollDueAt = null;
    this.batchPending = false;
    this.wakeupTime = null;
    this.pendingTargetNames.clear();
    this.fullBatchPollRequested = false;
    this.wakeups.length = 0;
    this.wakeupNameCount = 0;

    return timers ? Scope.close(timers.scope, Exit.void) : Effect.void;
  }
  private scheduleTimer(
    timers: Timers,
    key: "batch" | "wakeup" | "fullPoll",
    delay: number,
    action: Effect.Effect<void>,
  ): void {
    const timer = Effect.sleep(Math.min(delay, MAX_TIMER_DELAY)).pipe(
      Effect.andThen(() => (timers === this.timers ? action : Effect.void)),
    );

    FiberHandle.setUnsafe(timers[key], observeTimerFailure(this.runFork(timer)));
  }
  /**
   * Schedule a poll at the end of a fixed batch window with collected target names.
   *
   * Collects Job Names from multiple Pending Notifications during the batch
   * window, then triggers a single targeted poll for only those Workers.
   */
  private scheduleBatchPoll(): void {
    if (this.batchPending) {
      return;
    }

    this.batchPending = true;
    const timers = this.currentTimers();

    this.scheduleTimer(
      timers,
      "batch",
      MIN_POLL_INTERVAL,
      Effect.gen({ self: this }, function* flushPendingBatch() {
        this.batchPending = false;
        const names = this.fullBatchPollRequested ? undefined : new Set(this.pendingTargetNames);
        this.pendingTargetNames.clear();
        this.fullBatchPollRequested = false;
        yield* this.forkPoll(timers, this.poll(names));
      }),
    );
  }
  /**
   * Schedule a wakeup timer for a future-dated Job.
   *
   * Maintains a single timer set to the earliest known future Job's `nextRunAt`.
   * When the timer fires, checks the names associated with all due deadlines.
   * Unknown names or exhausted name tracking request full discovery instead.
   */
  private scheduleWakeup(jobName: string | undefined, nextRunAt: Date): void {
    const time = nextRunAt.getTime();
    const latestDeadline = this.wakeups[MAX_WAKEUP_DEADLINES - 1];

    if (
      latestDeadline !== undefined &&
      this.wakeups.length === MAX_WAKEUP_DEADLINES &&
      time > latestDeadline.time
    ) {
      return;
    }

    const index = this.wakeups.findIndex((deadline) => deadline.time >= time);
    let deadline = index === -1 ? undefined : this.wakeups[index];

    if (deadline?.time !== time) {
      deadline = { time, targetNames: new Set() };

      if (index === -1) {
        this.wakeups.push(deadline);
      } else {
        this.wakeups.splice(index, 0, deadline);
      }

      if (this.wakeups.length > MAX_WAKEUP_DEADLINES) {
        this.wakeupNameCount -= this.wakeups.pop()?.targetNames?.size ?? 0;
      }
    }

    if (deadline.targetNames && !deadline.targetNames.has(jobName ?? "")) {
      if (jobName === undefined || !jobName || this.wakeupNameCount === MAX_WAKEUP_NAMES) {
        this.wakeupNameCount -= deadline.targetNames.size;
        deadline.targetNames = undefined;
      } else {
        deadline.targetNames.add(jobName);
        this.wakeupNameCount += 1;
      }
    }

    if (this.wakeupTime && nextRunAt >= this.wakeupTime) {
      return;
    }

    this.armWakeup();
  }
  private armWakeup(): void {
    const [headDeadline] = this.wakeups;

    if (headDeadline === undefined) {
      return;
    }

    const nextRunAt = new Date(headDeadline.time);
    this.wakeupTime = nextRunAt;

    const delay = Math.max(
      nextRunAt.getTime() - this.clock.currentTimeMillisUnsafe() + POLL_GRACE_PERIOD,
      MIN_POLL_INTERVAL,
    );

    const timers = this.currentTimers();

    this.scheduleTimer(
      timers,
      "wakeup",
      delay,
      Effect.gen({ self: this }, function* wakePendingNames() {
        this.wakeupTime = null;

        if (delay > MAX_TIMER_DELAY) {
          this.armWakeup();

          return;
        }

        const now = yield* Clock.currentTimeMillis;
        const names = new Set<string>();
        let fullPoll = false;
        let [dueDeadline] = this.wakeups;

        while (dueDeadline !== undefined && dueDeadline.time <= now) {
          const deadline = dueDeadline;
          this.wakeups.shift();
          this.wakeupNameCount -= deadline.targetNames?.size ?? 0;

          if (deadline.targetNames) {
            for (const name of deadline.targetNames) {
              names.add(name);
            }
          } else {
            fullPoll = true;
          }

          [dueDeadline] = this.wakeups;
        }

        yield* this.forkPoll(timers, fullPoll ? this.poll() : this.poll(names));

        if (timers === this.timers && this.wakeups.length > 0 && this.wakeupTime === null) {
          this.armWakeup();
        }
      }),
    );
  }
  private readonly forkPoll = Effect.fnUntraced(function* forkPendingDiscovery(
    this: PendingNotificationRouter,
    timers: Timers,
    effect: Effect.Effect<void>,
  ) {
    const fiber = yield* FiberSet.run(
      timers.polls,
      Effect.suspend(() => (timers === this.timers && this.ctx.isRunning() ? effect : Effect.void)),
    );

    observeBackgroundFailure(fiber);
  }, Effect.uninterruptible);
  private pollAndScheduleNext(timers: Timers): Effect.Effect<void> {
    return this.poll().pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (timers === this.timers) {
            this.scheduleFullPoll();
          }
        }),
      ),
    );
  }
  private poll(targetNames?: ReadonlySet<string>): Effect.Effect<void> {
    const { timers } = this;
    const isCurrent = () => timers === this.timers && this.ctx.isRunning();

    return Effect.suspend(() =>
      isCurrent() ? this.onPoll(targetNames, isCurrent) : Effect.void,
    ).pipe(
      catchFailure((failure) =>
        Effect.sync(() => {
          this.ctx.emit("job:error", { error: toError(failure) });
        }),
      ),
    );
  }
  private scheduleFullPoll(): void {
    if (!this.started || !this.ctx.isRunning()) {
      return;
    }

    const interval = this.changeStreamActive
      ? this.ctx.options.safetyPollInterval
      : this.ctx.options.pollInterval;

    const dueAt = this.clock.monotonicTimeNanosUnsafe() + BigInt(Math.ceil(interval * 1_000_000));

    if (this.fullPollDueAt !== null && this.fullPollDueAt <= dueAt) {
      return;
    }

    this.fullPollDueAt = dueAt;
    this.armFullPoll();
  }
  private armFullPoll(): void {
    if (this.fullPollDueAt === null) {
      return;
    }

    const delay = Number(this.fullPollDueAt - this.clock.monotonicTimeNanosUnsafe()) / 1_000_000;
    const timers = this.currentTimers();

    this.scheduleTimer(
      timers,
      "fullPoll",
      delay,
      Effect.gen({ self: this }, function* runSafetyPoll() {
        if (this.fullPollDueAt !== null && this.fullPollDueAt > (yield* Clock.monotonicTimeNanos)) {
          this.armFullPoll();

          return;
        }

        this.fullPollDueAt = null;
        yield* this.forkPoll(timers, this.pollAndScheduleNext(timers));
      }),
    );
  }
}

/**
 * Acquire once in the initialized Layer. The captured runner is solely the
 * synchronous Node/stream notification bridge; discovery/dispatch stay Effects.
 * Each close invalidates its run before interruption, independently of executions.
 */
export const makePendingNotificationRouter = Effect.fnUntraced(function* makePendingNotifications(
  dependencies: NotificationDependencies,
  dispatch: PendingWorkDispatch,
) {
  const context = yield* Effect.context();
  const clock = yield* Clock.Clock;

  return yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new PendingNotificationRouter(dependencies, dispatch, Effect.runForkWith(context), clock),
    ),
    (router) => router.dispose,
  );
});
