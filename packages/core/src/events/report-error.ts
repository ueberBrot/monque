import type { Job } from "@/jobs";
import { toError } from "@/shared";

import type { EmitEvent } from "./types.js";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JavaScript can throw any value.
export const reportError = (emit: EmitEvent, thrown: unknown, job?: Job): void => {
  const error = toError(thrown);
  emit("scheduler:error", job ? { error, job } : { error });
};
