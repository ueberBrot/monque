import * as Context from "effect/Context";

import type { WorkerAdmissionState } from "./worker-admission-state.js";

export { WorkerAdmissionState } from "./worker-admission-state.js";

export class WorkerAdmission extends Context.Service<WorkerAdmission, WorkerAdmissionState>()(
  "@monque/core/scheduler/WorkerAdmission",
) {}
