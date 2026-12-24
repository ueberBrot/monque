import { z } from "zod";

export const cpuSampleSchema = z.object({ cpuMsPerJob: z.number(), commandsPerJob: z.number() });

export const median = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;

  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + upper) / 2 : upper;
};
