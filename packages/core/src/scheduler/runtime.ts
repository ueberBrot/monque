import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type { Collection } from "mongodb";

import { ConnectionError, ShutdownTimeoutError } from "@/shared";

import { attempt, fromPromise } from "./effects.js";
import { ChangeStreamHandler } from "./services/change-stream-handler.js";
import { JobExecution, makeJobExecutionLayer } from "./services/job-execution.js";
import type { JobOwnership } from "./services/job-ownership.js";
import { SchedulerMaintenance } from "./services/lifecycle-manager.js";
import type { MaintenanceRun } from "./services/lifecycle-manager.js";
import { makeOperationTelemetry } from "./services/operation-telemetry.js";
import { PendingNotificationRouter } from "./services/pending-notification-router.js";
import type { EmitEvent, ResolvedMonqueOptions } from "./services/types.js";
import { WorkerAdmission } from "./services/worker-admission.js";
import type { MonqueClock } from "./types.js";

/** Borrowed native inputs and the constructor-owned admission state. */
interface SchedulerDependencies {
  readonly collection: Collection;
  readonly clock: MonqueClock;
  readonly options: ResolvedMonqueOptions;
  readonly admission: WorkerAdmission["Service"];
  readonly ownership: JobOwnership;
  readonly emit: EmitEvent;
  readonly clearStatsCache: () => void;
}

export class Processing extends Context.Service<
  Processing,
  {
    readonly start: () => void;
    readonly stop: Effect.Effect<void>;
    /** Abort the signal of every running handler. */
    readonly abortRunning: () => void;
    readonly notifyRunnableJob: (name?: string) => void;
    readonly notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
  }
>()("@monque/core/scheduler/Processing") {}

const acquire = <T extends { readonly dispose: () => Promise<void> }>(resource: T) =>
  Effect.acquireRelease(Effect.succeed(resource), () =>
    Effect.promise(async () => {
      await resource.dispose();
    }),
  );

const makeProcessingLayer = ({
  collection,
  clock,
  options,
  ownership,
  emit,
  clearStatsCache,
  notifyPendingJob,
  publishRouter,
}: Omit<SchedulerDependencies, "admission"> & {
  readonly notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
  readonly publishRouter: (router: PendingNotificationRouter) => void;
}) =>
  Layer.effect(
    Processing,
    Effect.gen(function* acquireProcessing() {
      const count = yield* fromPromise(async () => await ownership.recoverStaleJobs([]));

      if (count > 0) {
        const nextRunAt = new Date(clock.now());
        yield* attempt(() => {
          emit("stale:recovered", { count });
          notifyPendingJob(undefined, nextRunAt);
        });
      }

      const activeName = yield* fromPromise(async () => await ownership.findActiveInstanceJob());

      yield* attempt(() => {
        if (activeName !== null) {
          throw new ConnectionError(
            `Another active Monque instance is using schedulerInstanceId "${options.schedulerInstanceId}". ` +
              `Found processing job "${activeName}" with recent heartbeat. ` +
              `Use a unique schedulerInstanceId or wait for the other instance to stop.`,
          );
        }
      });

      const processing = yield* JobExecution;
      const admission = yield* WorkerAdmission;
      const isRunning = () => admission.running;

      const runPollExit = Effect.runPromiseExitWith(yield* Effect.context());

      const notifications = yield* acquire(
        new PendingNotificationRouter({
          options,
          isRunning,
          clock,
          dispatch: async (targetNames, signal) => {
            const exit = await runPollExit(
              processing.poll(targetNames, () => !signal.aborted && isRunning()),
              { signal },
            );

            if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
              throw Cause.squash(exit.cause);
            }
          },
        }),
      );

      const streams = yield* acquire(
        new ChangeStreamHandler({ collection, isRunning, emit, clock }, notifications),
      );

      const maintenance = yield* acquire(
        new SchedulerMaintenance({
          options,
          collection,
          ownership,
          emit,
          clock,
          notifyPendingJob,
          activeClaimIds: () => admission.activeClaimIds(),
        }),
      );

      let maintenanceRun: MaintenanceRun | undefined;
      publishRouter(notifications);

      const start = () => {
        if (admission.running) {
          return;
        }

        admission.start();
        const { generation } = admission;
        const isCurrent = () => admission.running && admission.generation === generation;
        streams.setup();

        if (!isCurrent()) {
          return;
        }

        notifications.start();

        if (!isCurrent()) {
          return;
        }

        const acquiredRun = maintenance.start();

        if (isCurrent()) {
          maintenanceRun = acquiredRun;
        } else {
          acquiredRun.stop();
        }
      };

      const stop = Effect.gen(function* stopProcessing() {
        if (!admission.running) {
          return;
        }

        const deadline = clock.monotonicNow() + options.shutdownTimeout;
        const remaining = () => Math.max(0, deadline - clock.monotonicNow());

        const capturedMaintenance = maintenanceRun;
        admission.stop();
        const drain = processing.captureDrain();
        notifications.close();
        clearStatsCache();
        capturedMaintenance?.beginDrain();

        yield* Effect.raceFirst(
          fromPromise(async () => {
            // The callbacks above can restart the scheduler. That already replaced the stream.
            if (!admission.running) {
              await streams.close();
            }
          }).pipe(Effect.ignoreCause),
          Effect.suspend(() => Effect.sleep(remaining())),
        );
        const budget = remaining();

        const drained =
          budget > 0 ? yield* drain.await(budget) : drain.incompleteJobs().length === 0;

        capturedMaintenance?.stop();

        if (!drained) {
          const incompleteJobs = drain.incompleteJobs();

          const error = new ShutdownTimeoutError(
            `Shutdown timed out after ${options.shutdownTimeout}ms with ${incompleteJobs.length} incomplete jobs`,
            incompleteJobs,
          );

          emit("job:error", { error });
        }
      }).pipe(Effect.provideService(Clock.Clock, yield* Clock.Clock));

      return {
        start,
        stop,
        notifyPendingJob,
        abortRunning: processing.abortRunning,
        notifyRunnableJob: (name?: string) => {
          notifications.notifyRunnableJob(name);
        },
      };
    }),
  );

/** Instance composition acquires owners without starting a processing generation. */
export const makeSchedulerLayer = (
  {
    collection,
    clock,
    options,
    admission,
    ownership,
    emit,
    clearStatsCache,
  }: SchedulerDependencies,
  telemetry = makeOperationTelemetry(),
) =>
  Layer.unwrap(
    Effect.sync(() => {
      let router: PendingNotificationRouter | undefined;
      let ready = false;

      const notifyPendingJob = (name: string | undefined, nextRunAt: Date) => {
        if (ready && admission.running) {
          router?.notifyPendingJob(name, nextRunAt);
        }
      };

      const notifyJobFinished = (name: string) => {
        if (ready) {
          router?.notifyRunnableJob(name);
        }
      };

      return makeProcessingLayer({
        collection,
        clock,
        options,
        ownership,
        emit,
        clearStatsCache,
        notifyPendingJob,
        publishRouter: (acquired) => {
          router = acquired;
        },
      }).pipe(
        Layer.provideMerge(
          makeJobExecutionLayer(
            { collection, clock, options, ownership, emit, notifyPendingJob, notifyJobFinished },
            telemetry,
          ),
        ),
        Layer.provideMerge(Layer.succeed(WorkerAdmission, admission)),
        Layer.tap(() =>
          Effect.sync(() => {
            ready = true;
          }),
        ),
      );
    }),
  );
