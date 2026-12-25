// @vitest-environment jsdom
import { ResponseError } from "@orpc/client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useDocumentVisiblePollingInterval } from "@/lib/document-visibility";
import { createDashboardQueryClient } from "@/query-client";

interface ProbeOptions {
  readonly pollingIntervalMs?: number;
  readonly cadence?: number;
  readonly failures?: number;
  readonly status?: number;
}

const PollingProbe = ({
  requests,
  pollingIntervalMs = 100,
  cadence = 1,
  failures = 3,
  status = 500,
}: ProbeOptions & { readonly requests: number[] }) => {
  const refetchInterval = useDocumentVisiblePollingInterval(pollingIntervalMs, cadence);
  useQuery({
    refetchInterval,
    queryKey: ["polling"],
    queryFn: async () => {
      requests.push(Date.now());

      if (requests.length <= failures) {
        throw new ResponseError({ response: { status, headers: {}, body: null } });
      }

      return await Promise.resolve("recovered");
    },
  });

  return null;
};

const renderProbe = (options: ProbeOptions = {}) => {
  const requests: number[] = [];
  render(
    <QueryClientProvider client={createDashboardQueryClient()}>
      <PollingProbe requests={requests} {...options} />
    </QueryClientProvider>,
  );

  return requests;
};

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe(useDocumentVisiblePollingInterval, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps the delay below the timer limit after cadence, jitter and backoff", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const requests = renderProbe({ pollingIntervalMs: 1_000_000_000, cadence: 3, failures: 1 });
    await advance(30);
    expect(requests).toHaveLength(1);
  });

  it.each([401, 403])("stops after a response with status %i", async (status) => {
    const requests = renderProbe({ status });
    await advance(2000);
    expect(requests).toHaveLength(1);
  });

  it("polls only while the document is visible", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const requests = renderProbe({ failures: 0 });
    await advance(2000);
    expect(requests).toHaveLength(1);
    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(150);
    expect(requests).toHaveLength(2);
  });

  it("backs off repeated failed polls and restores the interval after recovery", async () => {
    const requests = renderProbe();
    await advance(2000);
    const gaps = requests.slice(1).map((time, i) => time - (requests[i] ?? 0));
    expect(gaps[0]).toBeGreaterThanOrEqual(200);
    expect(gaps[1]).toBeGreaterThanOrEqual(400);
    expect(gaps[2]).toBeGreaterThanOrEqual(800);
    expect(gaps[3]).toBeGreaterThanOrEqual(100);
    expect(gaps[3]).toBeLessThanOrEqual(110);
  });
});
