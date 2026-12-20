import { fileURLToPath } from "node:url";
import type { Trace } from "vitest-spock";
import { runSpockTrace } from "vitest-spock/node";

const rootDir = fileURLToPath(new URL("../../../../", import.meta.url));

export const checkTrace = async (model: "lease" | "lifecycle" | "ownership", trace: Trace) => {
  const report = await runSpockTrace(
    { model, ndjson: trace.toNdjson(), spec: `spec/${model}.spock` },
    { rootDir },
  );

  return report.outcome;
};
