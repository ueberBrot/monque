import { useCallback, useRef, useSyncExternalStore } from "react";

import { readManagementError } from "@/management-errors";

interface PollingQuery {
  state: {
    error: unknown;
    errorUpdateCount: number;
    dataUpdateCount: number;
  };
}

interface PollingFailure {
  errors: number;
  successes: number;
  count: number;
}

interface PollingState {
  failures: WeakMap<PollingQuery, PollingFailure>;
  jitter: number;
}

type PollingInterval = (query: PollingQuery) => number | false;

/** The largest delay that `setTimeout` accepts. */
const MAX_TIMER_DELAY = 2_147_483_647;

const subscribeToDocumentVisibility = (onStoreChange: () => void): (() => void) => {
  document.addEventListener("visibilitychange", onStoreChange);

  return () => {
    document.removeEventListener("visibilitychange", onStoreChange);
  };
};

const isDocumentVisible = (): boolean => document.visibilityState !== "hidden";

const useDocumentVisible = (): boolean =>
  useSyncExternalStore(subscribeToDocumentVisibility, isDocumentVisible);

const useDocumentVisiblePollingInterval = (
  pollingIntervalMs: number | undefined,
  cadence = 1,
): PollingInterval => {
  const documentVisible = useDocumentVisible();
  const pollingState = useRef<PollingState>(null);

  return useCallback(
    (query: PollingQuery) => {
      if (pollingIntervalMs === undefined || !documentVisible) {
        return false;
      }

      const { failures, jitter } = pollingState.current ?? {
        failures: new WeakMap(),
        jitter: 1 + Math.random() * 0.1,
      };

      pollingState.current = { failures, jitter };
      const { status } = readManagementError(query.state.error);

      if (status === 401 || status === 403) {
        return false;
      }

      const { error, errorUpdateCount: errors, dataUpdateCount: successes } = query.state;
      const previous = failures.get(query);
      let count = previous?.successes === successes ? previous.count : 0;

      if (error !== null && (count === 0 || previous?.errors !== errors)) {
        count += 1;
        failures.set(query, { errors, successes, count });
      }

      const backoff = 2 ** Math.min(count, 5);

      return Math.min(Math.round(pollingIntervalMs * cadence * jitter * backoff), MAX_TIMER_DELAY);
    },
    [pollingIntervalMs, documentVisible, cadence],
  );
};

export { useDocumentVisible, useDocumentVisiblePollingInterval };
