import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

import { JobOwnership } from "./job-ownership.js";
import { JobProcessor } from "./job-processor.js";
import type { ExecutionDependencies, ExecutionDrain } from "./job-processor.js";
import { makeOperationTelemetry } from "./operation-telemetry.js";
import type { OperationTelemetry } from "./operation-telemetry.js";
import { WorkerAdmission } from "./worker-admission.js";

export class JobExecution extends Context.Service<
  JobExecution,
  {
    readonly poll: (
      targetNames?: ReadonlySet<string>,
      isCurrent?: () => boolean,
    ) => Effect.Effect<void, unknown>;
    readonly captureDrain: () => ExecutionDrain;
    readonly abortRunning: () => void;
  }
>()("@monque/core/scheduler/JobExecution") {}

export const makeJobExecution = Effect.fnUntraced(function* makeJobExecution(
  dependencies: ExecutionDependencies,
  telemetry: OperationTelemetry = makeOperationTelemetry(),
) {
  return new JobProcessor(
    dependencies,
    yield* JobOwnership,
    yield* WorkerAdmission,
    yield* Scope.Scope,
    telemetry,
  );
});

export const makeJobExecutionLayer = (
  dependencies: ExecutionDependencies,
  telemetry: OperationTelemetry = makeOperationTelemetry(),
) => Layer.effect(JobExecution, makeJobExecution(dependencies, telemetry));
