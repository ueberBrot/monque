import type { MonqueClock } from "../types.js";
import { setTimer } from "./timers.js";
import type { ResolvedMonqueOptions } from "./types.js";
import { WakeupDeadlines } from "./wakeup-deadlines.js";

/**
 * Claim due jobs under these names, or under all names. An aborted run must not claim any more. This
 * reports its own errors, so it rejects only if a listener throws.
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

/** Notification delivery is synchronous; stream closure changes availability, not routing. */
export type PendingNotificationSink = Pick<
  PendingNotificationRouter,
  "notifyPendingJob" | "notifyRunnableJob" | "setChangeStreamActive"
>;

/** How long notifications are collected before one poll (ms) */
const BATCH_WINDOW = 100;

/** Grace period after nextRunAt before scheduling a wakeup poll (ms) */
const POLL_GRACE_PERIOD = 200;

/** Everything between the first notification or `start()` and the next `close()`. */
interface NotificationRun {
  readonly controller: AbortController;
  readonly timers: Map<"batch" | "wakeup" | "fullPoll", () => void>;
  /** Names of the current batch window. Undefined if it needs a poll for all names. */
  batchNames: Set<string> | undefined;
  readonly deadlines: WakeupDeadlines;
  wakeupAt: number;
  started: boolean;
  fullPollDueAt: number;
}

/**
 * Decides when to poll and for which names: after notifications, when a future job becomes due,
 * and at a fixed interval for everything else.
 */
export class PendingNotificationRouter {
  private readonly ctx: NotificationDependencies;
  private run: NotificationRun | undefined;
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
    this.changeStreamActive = active;

    if (this.run) {
      this.scheduleFullPoll(this.run);
    }
  }
  notifyPendingJob(jobName: string | undefined, nextRunAt: Date): void {
    if (nextRunAt.getTime() <= this.ctx.clock.now()) {
      this.notifyRunnableJob(jobName);
    } else if (this.accepts()) {
      this.scheduleWakeup(this.currentRun(), jobName, nextRunAt.getTime());
    }
  }
  notifyRunnableJob(jobName?: string): void {
    if (!this.accepts()) {
      return;
    }

    const run = this.currentRun();

    if (jobName === undefined || jobName === "") {
      run.batchNames = undefined;
    } else {
      run.batchNames?.add(jobName);
    }

    // The window is fixed, so that steady notifications cannot postpone the poll.
    if (!run.timers.has("batch")) {
      this.setRunTimer(run, "batch", BATCH_WINDOW, () => {
        const { batchNames } = run;
        run.batchNames = new Set();
        this.startPoll(run, batchNames);
      });
    }
  }
  /** Stops new polls without waiting. A claim that was sent still ends in a job or a release. */
  close(): void {
    const { run } = this;

    if (!run) {
      return;
    }

    this.run = undefined;

    for (const cancel of run.timers.values()) {
      cancel();
    }

    run.controller.abort();
  }
  /** Also waits for the claims of every earlier close, because the database can close next. */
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
      batchNames: new Set(),
      deadlines: new WakeupDeadlines(),
      wakeupAt: Infinity,
      started: false,
      fullPollDueAt: Infinity,
    };

    return this.run;
  }
  private setRunTimer(
    { timers }: NotificationRun,
    key: "batch" | "wakeup" | "fullPoll",
    delay: number,
    action: () => void,
  ): void {
    timers.get(key)?.();
    timers.set(
      key,
      setTimer(
        this.ctx.clock,
        () => {
          timers.delete(key);
          action();
        },
        delay,
      ),
    );
  }
  /** One timer waits for the earliest deadline. */
  private scheduleWakeup(run: NotificationRun, jobName: string | undefined, time: number): void {
    run.deadlines.add(time, jobName);

    if (time < run.wakeupAt) {
      this.armWakeup(run);
    }
  }
  private armWakeup(run: NotificationRun): void {
    const { next } = run.deadlines;

    if (next === undefined) {
      return;
    }

    run.wakeupAt = next;
    const delay = Math.max(next - this.ctx.clock.now() + POLL_GRACE_PERIOD, BATCH_WINDOW);
    this.setRunTimer(run, "wakeup", delay, () => {
      run.wakeupAt = Infinity;
      this.startPoll(run, run.deadlines.takeDue(this.ctx.clock.now()));

      if (run === this.run && run.wakeupAt === Infinity) {
        this.armWakeup(run);
      }
    });
  }
  private scheduleFullPoll(run: NotificationRun): void {
    if (!run.started || !this.ctx.isRunning()) {
      return;
    }

    const { pollInterval, safetyPollInterval } = this.ctx.options;
    const now = this.ctx.clock.monotonicNow();
    const dueAt = now + (this.changeStreamActive ? safetyPollInterval : pollInterval);

    if (dueAt < run.fullPollDueAt) {
      run.fullPollDueAt = dueAt;
      this.setRunTimer(run, "fullPoll", dueAt - now, () => {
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
    const poll = this.poll(run, targetNames).finally(onEnd);
    this.polls.add(poll);
    void poll.finally(() => {
      this.polls.delete(poll);
    });
  }
  private async poll(
    { controller }: NotificationRun,
    targetNames: ReadonlySet<string> | undefined,
  ): Promise<void> {
    if (this.ctx.isRunning()) {
      await this.ctx.dispatch(targetNames, controller.signal);
    }
  }
}
