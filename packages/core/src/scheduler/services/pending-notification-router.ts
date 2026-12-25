import type { ResolvedMonqueOptions } from "../options.js";
import { MAX_TIMER_DELAY } from "../timers.js";
import type { MonqueClock } from "../types.js";
import { WakeupDeadlines } from "./wakeup-deadlines.js";

/**
 * Claim due jobs under these names, or under all names. An aborted run must not claim any more. This
 * reports its own errors and never rejects.
 */
export type PendingWorkDispatch = (
  targetNames: ReadonlySet<string> | undefined,
  signal: AbortSignal,
) => Promise<void>;

interface NotificationDependencies {
  readonly isRunning: () => boolean;
  readonly options: Pick<ResolvedMonqueOptions, "pollInterval" | "safetyPollInterval">;
  readonly clock: MonqueClock;
  readonly dispatch: PendingWorkDispatch;
}

export type PendingNotificationSink = Pick<
  PendingNotificationRouter,
  "notifyObservedJob" | "setChangeStreamActive"
>;

/** Wake the scheduler for a job with this name, or with any name, now or once it is due. */
export type NotifyPendingJob = (name?: string, nextRunAt?: Date) => void;

/** The shortest time between two polls for observed jobs (ms) */
const OBSERVED_POLL_INTERVAL = 20;

/** Everything between the first notification or `start()` and the next `close()`. */
interface NotificationRun {
  readonly controller: AbortController;
  readonly timers: Map<"observed" | "wakeup" | "fullPoll", () => void>;
  /** The names of the next poll for observed jobs. Null if it needs a poll for all names. */
  observedNames: Set<string> | null;
  readonly deadlines: WakeupDeadlines;
  started: boolean;
  fullPollDueAt: number;
}

/**
 * Decides when to poll and for which names: after notifications, when a future job becomes due,
 * and at a fixed interval for everything else.
 */
export class PendingNotificationRouter {
  private readonly ctx: NotificationDependencies;
  private run: NotificationRun | null = null;
  private readonly polls = new Set<Promise<void>>();
  private changeStreamActive = false;
  private disposed = false;
  constructor(ctx: NotificationDependencies) {
    this.ctx = ctx;
  }
  /** Poll for all names now and at every interval. */
  start(): void {
    if (!this.accepts()) {
      return;
    }

    const run = this.currentRun();

    if (!run.started) {
      run.started = true;
      this.startFullPoll(run);
    }
  }
  /** Stream availability can shorten, but never postpone, the next poll for all names. */
  setChangeStreamActive(active: boolean): void {
    if (this.changeStreamActive === active) {
      return;
    }

    this.changeStreamActive = active;

    if (this.run) {
      this.scheduleFullPoll(this.run);
    }
  }
  /** Poll at once, or when the job becomes due. */
  notifyPendingJob(name?: string, nextRunAt?: Date): void {
    this.notify(name, nextRunAt, (run) => {
      this.startPoll(run, name === undefined ? undefined : new Set([name]));
    });
  }
  /**
   * The same for a job that a change stream or a read reported. Every scheduler sees that job, but
   * only one gets it, so these polls keep a minimum distance.
   */
  notifyObservedJob(name?: string, nextRunAt?: Date): void {
    this.notify(name, nextRunAt, (run) => {
      if (name === undefined) {
        run.observedNames = null;
      } else {
        run.observedNames?.add(name);
      }

      if (!run.timers.has("observed")) {
        this.pollObserved(run);
      }
    });
  }
  /** Stops new polls without waiting. A claim that was sent still ends in a job or a release. */
  close(): void {
    const { run } = this;

    if (!run) {
      return;
    }

    this.run = null;

    for (const cancel of run.timers.values()) {
      cancel();
    }

    run.controller.abort();
  }
  /** Also waits for the reads of every earlier close, because the database can close next. */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.close();
    await Promise.allSettled(this.polls);
  }
  private accepts(): boolean {
    return !this.disposed && this.ctx.isRunning();
  }
  private currentRun(): NotificationRun {
    this.run ??= {
      controller: new AbortController(),
      timers: new Map(),
      observedNames: new Set(),
      deadlines: new WakeupDeadlines(),
      started: false,
      fullPollDueAt: Infinity,
    };

    return this.run;
  }
  private setRunTimer(
    { timers }: NotificationRun,
    key: "observed" | "wakeup" | "fullPoll",
    delay: number,
    action: () => void,
  ): void {
    timers.get(key)?.();
    timers.set(
      key,
      this.ctx.clock.setTimer(() => {
        timers.delete(key);
        action();
      }, delay),
    );
  }
  private notify(
    name: string | undefined,
    nextRunAt: Date | undefined,
    pollNow: (run: NotificationRun) => void,
  ): void {
    if (!this.accepts()) {
      return;
    }

    const now = this.ctx.clock.now();
    const time = nextRunAt?.getTime() ?? now;

    // MongoDB can store dates that are NaN in JavaScript. Such a job waits for a full poll.
    if (time <= now) {
      pollNow(this.currentRun());
    } else if (time > now) {
      this.scheduleWakeup(this.currentRun(), name, time);
    }
  }
  private pollObserved(run: NotificationRun): void {
    const { observedNames } = run;

    if (observedNames?.size === 0) {
      return;
    }

    run.observedNames = new Set();
    this.setRunTimer(run, "observed", OBSERVED_POLL_INTERVAL, () => {
      this.pollObserved(run);
    });
    this.startPoll(run, observedNames ?? undefined);
  }
  /** One timer waits for the earliest deadline. */
  private scheduleWakeup(run: NotificationRun, jobName: string | undefined, time: number): void {
    run.deadlines.add(time, jobName);

    if (run.deadlines.next === time) {
      this.armWakeup(run);
    }
  }
  private armWakeup(run: NotificationRun): void {
    const { next } = run.deadlines;

    if (next === undefined) {
      return;
    }

    const delay = Math.max(next - this.ctx.clock.now(), 0);

    // After a shortened delay, or if the timer is early, no job is due yet.
    this.setRunTimer(run, "wakeup", Math.min(delay, MAX_TIMER_DELAY), () => {
      const names = run.deadlines.takeDue(this.ctx.clock.now());

      if (names?.size !== 0) {
        this.startPoll(run, names);
      }

      if (run === this.run) {
        this.armWakeup(run);
      }
    });
  }
  private scheduleFullPoll(run: NotificationRun): void {
    if (!run.started) {
      return;
    }

    const { pollInterval, safetyPollInterval } = this.ctx.options;
    const delay = this.changeStreamActive ? safetyPollInterval : pollInterval;
    const dueAt = this.ctx.clock.monotonicNow() + delay;

    if (dueAt < run.fullPollDueAt) {
      run.fullPollDueAt = dueAt;
      this.setRunTimer(run, "fullPoll", delay, () => {
        run.fullPollDueAt = Infinity;
        this.startFullPoll(run);
      });
    }
  }
  private startFullPoll(run: NotificationRun): void {
    this.startPoll(run, undefined, () => {
      if (run === this.run) {
        this.scheduleFullPoll(run);
      }
    });
  }
  private startPoll(
    run: NotificationRun,
    targetNames: ReadonlySet<string> | undefined,
    onEnd?: () => void,
  ): void {
    const poll = this.ctx.dispatch(targetNames, run.controller.signal).finally(onEnd);
    this.polls.add(poll);
    void poll.finally(() => {
      this.polls.delete(poll);
    });
  }
}
