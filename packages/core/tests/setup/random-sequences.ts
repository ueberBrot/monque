import * as fc from "fast-check";
import { expect } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { forEachSequential } from "./sequential.js";
import { checkTrace } from "./spock.js";

export const SEQUENCES_TIMEOUT = 180_000;

interface Scenario<Action extends string> {
  observe: () => Promise<Record<string, boolean | number>>;
  /** Each action returns the model step it took, or null when it did not apply. */
  perform: Record<Action, () => Promise<string | null>>;
  /**
   * Wait until the system takes no more hidden steps. The trace then shows the state in a step
   * `settle` of the model, because the state right after an action is not known.
   */
  settle?: () => Promise<void>;
  /** ID of each job that a handler received. A handler must receive a job only once. */
  received?: readonly string[];
  cleanup: () => Promise<void>;
}

/** Run random sequences of the actions and check every step against `spec/<model>.spock`. */
export const checkSequences = async <Action extends string>(
  model: string,
  {
    first = [],
    actions,
    runs,
  }: {
    /** Actions that every sequence starts with, to reach a state that random ones rarely reach. */
    first?: readonly Action[];
    actions: readonly Action[];
    runs: number;
  },
  prepare: () => Promise<Scenario<Action>>,
): Promise<void> => {
  const sequences = fc.array(fc.constantFrom(...actions), { maxLength: 20, size: "max" });

  await fc.assert(
    fc.property(sequences, async (sequence) => {
      const { observe, perform, settle, received = [], cleanup } = await prepare();

      try {
        const trace = createTrace(await observe());
        await forEachSequential([...first, ...sequence], async (action) => {
          const step = await perform[action]();

          if (step !== null && settle) {
            trace.step(step, {});
            await settle();
            trace.step("settle", await observe());
          } else if (step !== null) {
            trace.step(step, await observe());
          }
        });
        await expect(checkTrace(model, trace)).resolves.toMatchObject({ kind: "matches" });
        expect(received).toStrictEqual([...new Set(received)]);
      } finally {
        await cleanup();
      }
    }),
    {
      numRuns: runs,
      // Stop before Vitest does, so that a failure still prints the sequence that caused it.
      plugins: [fc.interruptAfterTimeLimit(SEQUENCES_TIMEOUT - 15_000, { failOnInterrupt: true })],
    },
  );
};

/** Turn a synchronous call into an action that always takes the same step. */
export const act = (step: string, change: () => void) => async () => {
  change();

  return await Promise.resolve(step);
};
