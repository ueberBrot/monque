import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScenarioHeaderFetch } from "../../src/scenario-header-fetch.js";

describe(createScenarioHeaderFetch, () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds the scenario to a copy of the request", async () => {
    const fetch = vi.fn<(request: Request) => Promise<Response>>(
      async () => await Promise.resolve(new Response(null, { status: 204 })),
    );

    vi.stubGlobal("fetch", fetch);

    const original = new Request("https://dashboard.test/api/rpc/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    await createScenarioHeaderFetch("failed-jobs")(original, { credentials: "include" });
    const [received] = fetch.mock.calls[0] ?? [];

    expect(received).toMatchObject({
      method: "POST",
      url: original.url,
      credentials: "include",
    });
    expect(Object.fromEntries(received?.headers ?? [])).toStrictEqual({
      "content-type": "application/json",
      "x-monque-dev-scenario": "failed-jobs",
    });
    expect(original.headers.has("x-monque-dev-scenario")).toBe(false);
  });
});
