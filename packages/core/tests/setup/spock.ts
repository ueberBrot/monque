import { fileURLToPath } from "node:url";
import type { Trace } from "vitest-spock";
import { runSpockTrace } from "vitest-spock/node";

const rootDir = fileURLToPath(new URL("../../../../", import.meta.url));

export const checkTrace = async (model: string, trace: Trace) => {
  const { outcome } = await runSpockTrace(
    { model, ndjson: trace.toNdjson(), spec: `spec/${model}.spock` },
    { rootDir },
  );

  if (outcome.kind === "error") {
    throw new Error(`Spock did not check ${model}: ${outcome.message}`);
  }

  return outcome;
};
