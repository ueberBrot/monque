import { describe, it } from "vite-plus/test";

import { createManagementHandler } from "@/index";
import {
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

describe("health route", () => {
  it.each([
    [true, "ok"],
    [false, "unavailable"],
  ])("reports a scheduler that runs (%s) as %s without authorization", async (running, status) => {
    const handle = createManagementHandler({
      monque: createManagementMonque({ isRunning: () => running }),
      authorize: () => false,
    });

    await expectJsonResponse(await handleManagementGet(handle, "/api/v1/health"), 200, {
      status,
      scheduler: { running },
    });
  });
});
