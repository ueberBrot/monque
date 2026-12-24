import type { DashboardDevScenarioId } from "./mock/scenario-catalog.js";

const createScenarioHeaderFetch =
  (scenarioId: DashboardDevScenarioId): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    request.headers.set("x-monque-dev-scenario", scenarioId);

    // semguard: -typescript/fetch-without-timeout -- The request carries the signal of the caller.
    return await fetch(request);
  };

export { createScenarioHeaderFetch };
