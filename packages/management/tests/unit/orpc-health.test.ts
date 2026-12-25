import { describe, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import {
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

describe("health route", () => {
  it.each([
    [true, "ok"],
    [false, "unavailable"],
  ])("reports a scheduler that runs (%s) as %s without authorization", async (healthy, status) => {
    const surface = createManagementSurface({
      monque: createManagementMonque({ isRunning: () => healthy }),
      authorize: () => false,
    });

    await expectJsonResponse(await handleManagementGet(surface, "/api/v1/health"), 200, {
      status,
      scheduler: { healthy },
    });
  });
});
