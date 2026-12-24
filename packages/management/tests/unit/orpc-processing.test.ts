import { Monque } from "@monque/core";
import { MongoClient } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementAuthorize } from "@/surface";

import {
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
  handleManagementPost,
} from "./management-test-utils.js";

// Processing controls need no connection or initialized collection.
const createScheduler = function createScheduler(): Monque {
  return new Monque(new MongoClient("mongodb://localhost:27017").db("processing-controls"));
};

describe("local processing controls", () => {
  it("returns only public processing fields from a custom facade", async () => {
    const surface = createManagementSurface({
      monque: createManagementMonque({
        getProcessingState: () => ({
          instanceId: "custom",
          paused: false,
          globallyPaused: false,
          privateSetting: "hidden",
        }),
      }),
    });

    await expectJsonResponse(await handleManagementGet(surface, "/api/v1/processing"), 200, {
      instanceId: "custom",
      paused: false,
      globallyPaused: false,
    });
  });

  it("preserves worker pauses across global resume and reports the effective state", async () => {
    const monque = createScheduler();
    const surface = createManagementSurface({ monque });
    const initial = await handleManagementGet(surface, "/api/v1/processing");
    const { instanceId } = monque.getProcessingState();
    await expectJsonResponse(initial, 200, { instanceId, paused: false, globallyPaused: false });

    const pausedWorker = await handleManagementPost(surface, "/api/v1/processing/actions/pause", {
      instanceId,
      name: "email",
    });

    const pausedScheduler = await handleManagementPost(
      surface,
      "/api/v1/processing/actions/pause",
      { instanceId },
    );

    expect([pausedWorker.status, pausedScheduler.status]).toStrictEqual([200, 200]);
    await expectJsonResponse(
      await handleManagementPost(surface, "/api/v1/processing/actions/resume", { instanceId }),
      200,
      {
        instanceId,
        paused: false,
        globallyPaused: false,
      },
    );
    await expectJsonResponse(
      await handleManagementGet(surface, "/api/v1/processing?name=email"),
      200,
      {
        instanceId,
        name: "email",
        paused: true,
        globallyPaused: false,
      },
    );
    await expectJsonResponse(
      await handleManagementPost(surface, "/api/v1/processing/actions/resume", {
        instanceId,
        name: "email",
      }),
      200,
      {
        instanceId,
        name: "email",
        paused: false,
        globallyPaused: false,
      },
    );
    expect(monque.isPaused("email")).toBe(false);
  });

  it("rejects a different scheduler identity without changing processing", async () => {
    const monque = createScheduler();
    const surface = createManagementSurface({ monque });
    await expectJsonResponse(
      await handleManagementPost(surface, "/api/v1/processing/actions/pause", {
        instanceId: createScheduler().getProcessingState().instanceId,
      }),
      409,
      { error: "Scheduler instance changed; refresh before retrying" },
    );
    expect(monque.isPaused()).toBe(false);
  });

  it("authorizes the worker name and scheduler identity and denies unapproved scopes", async () => {
    const monque = createScheduler();
    const { instanceId } = monque.getProcessingState();

    const surface = createManagementSurface({
      monque,
      authorize: ({ action, name, instanceId: target }) =>
        action === "read" || (name === "email" && target === instanceId),
    });

    const scoped = await handleManagementGet(surface, "/api/v1/capabilities?name=email");
    await expect(scoped.json()).resolves.toMatchObject({ actions: { pause: true, resume: true } });
    const global = await handleManagementGet(surface, "/api/v1/capabilities");
    await expect(global.json()).resolves.toMatchObject({
      actions: { pause: false, resume: false },
    });

    const response = await handleManagementPost(surface, "/api/v1/processing/actions/pause", {
      instanceId,
      name: "email",
    });

    expect(response.status).toBe(200);
    const workerPaused = monque.isPaused("email");

    const globalPause = await handleManagementPost(surface, "/api/v1/processing/actions/pause", {
      instanceId,
    });

    expect(globalPause.status).toBe(403);
    expect({ workerPaused, globallyPaused: monque.isPaused() }).toStrictEqual({
      workerPaused: true,
      globallyPaused: false,
    });
  });

  it("passes no worker name to the authorization of a global action", async () => {
    const monque = createScheduler();
    const { instanceId } = monque.getProcessingState();
    const authorize = vi.fn<ManagementAuthorize>(() => true);
    const surface = createManagementSurface({ monque, authorize });
    await handleManagementPost(surface, "/api/v1/processing/actions/pause", { instanceId });
    await handleManagementGet(surface, "/api/v1/capabilities");

    const inputs = authorize.mock.calls.flatMap(([input]) =>
      input.action === "pause" ? [input] : [],
    );

    expect(inputs).toStrictEqual([
      { action: "pause", context: {}, instanceId },
      { action: "pause", context: {}, instanceId },
    ]);
  });

  it("rejects a read of the state without scheduler support", async () => {
    const surface = createManagementSurface({ monque: createManagementMonque() });
    await expectJsonResponse(await handleManagementGet(surface, "/api/v1/processing"), 403, {
      error: "Processing state is unsupported",
    });
  });

  it.each([
    {},
    { instanceId: "" },
    { instanceId: "test", name: "" },
    { instanceId: "test", name: "   " },
  ])("rejects malformed control requests %j", async (body) => {
    const monque = createScheduler();
    const surface = createManagementSurface({ monque });
    const response = await handleManagementPost(surface, "/api/v1/processing/actions/pause", body);
    expect(response.status).toBe(400);
    expect(monque.isPaused()).toBe(false);
  });
});
