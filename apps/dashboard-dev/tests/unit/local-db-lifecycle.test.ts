import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { setImmediate } from "node:timers/promises";
import type * as CoreModule from "@monque/core";
import type * as ManagementModule from "@monque/management";
import { fromPartial } from "@total-typescript/shoehorn";
import type * as MongodbModule from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type * as DemoWorkloadJsModule from "../../src/local-db/demo-workload.js";
import { createLocalDbManagementServer } from "../../src/local-db/management-server.js";
import type * as ScenariosJsModule from "../../src/local-db/scenarios.js";

const runtime = vi.hoisted(() => ({
  connect: vi.fn<() => Promise<void>>(),
  close: vi.fn<() => Promise<void>>(),
  initialize: vi.fn<() => Promise<void>>(),
  stop: vi.fn<() => Promise<void>>(),
  startDemo: vi.fn<() => () => void>(),
}));

vi.mock(import("mongodb"), async () => {
  const { createMongoClientDouble } = await import("../setup/mock-mongo-client.js");

  return fromPartial<typeof MongodbModule>({
    MongoClient: createMongoClientDouble(runtime.connect, runtime.close),
  });
});

vi.mock(import("@monque/core"), () =>
  fromPartial<typeof CoreModule>({
    Monque: class {
      initialize = runtime.initialize;
      stop = runtime.stop;
    },
  }),
);

vi.mock(import("@monque/management"), () =>
  fromPartial<typeof ManagementModule>({ createManagementSurface: () => ({}) }),
);

vi.mock(import("../../src/local-db/scenarios.js"), () =>
  fromPartial<typeof ScenariosJsModule>({
    createScenario: () => [],
    registerScenarioWorkers: vi.fn<() => void>(),
  }),
);

vi.mock(import("../../src/local-db/demo-workload.js"), () =>
  fromPartial<typeof DemoWorkloadJsModule>({ startDemoWorkload: runtime.startDemo }),
);

describe("local MongoDB server", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });
  it("keeps the credentials of the connection out of its error messages", async () => {
    const mongoUri = "mongodb://operator:private-password@localhost:27018";
    runtime.connect.mockRejectedValue(new Error(`Authentication failed for ${mongoUri}`));
    const server = createLocalDbManagementServer({ mongoUri });

    const message =
      "Could not connect to dashboard dev MongoDB. Check MONQUE_DASHBOARD_DEV_MONGO_URI.";

    const request = new IncomingMessage(new Socket());
    request.method = "GET";
    request.url = "/v1/health";
    const response = new ServerResponse(request);
    const ended = vi.spyOn(response, "end").mockReturnValue(response);
    await server.middleware(request, response, vi.fn<() => void>());
    const body = String(ended.mock.calls[0]?.[0]);

    await expect(server.start()).rejects.toThrow(message);
    await expect(server.start()).rejects.not.toThrow("private-password");
    expect(response.statusCode).toBe(503);
    expect(body).toContain(message);
    expect(body).not.toContain("private-password");
  });

  it("waits for an immediately interrupted startup and releases its scheduler and connection", async () => {
    const connection: PromiseWithResolvers<void> = Promise.withResolvers();
    runtime.connect.mockReturnValue(connection.promise);
    const server = createLocalDbManagementServer();
    const starting = server.start();
    let closed = false;

    const close = async () => {
      await server.close();
      closed = true;
    };

    const closing = close();

    await setImmediate();
    expect(closed).toBe(false);
    connection.resolve();
    await Promise.all([starting, closing]);
    expect(runtime.connect).toHaveBeenCalledOnce();
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.close).toHaveBeenCalledOnce();
  });

  it("shares concurrent startups and shutdowns, then creates a fresh runtime on restart", async () => {
    const server = createLocalDbManagementServer();
    await Promise.all([server.start(), server.start()]);
    expect(runtime.connect).toHaveBeenCalledOnce();
    await Promise.all([server.close(), server.close()]);
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.close).toHaveBeenCalledOnce();
    await server.start();
    expect(runtime.connect).toHaveBeenCalledTimes(2);
    await server.close();
    expect(runtime.close).toHaveBeenCalledTimes(2);
  });

  it("waits for shutdown before restarting and recovers from a failed connection", async () => {
    const server = createLocalDbManagementServer();
    runtime.connect.mockRejectedValueOnce(new Error("MongoDB unavailable"));
    await expect(server.start()).rejects.toThrow("Could not connect");
    expect(runtime.close).toHaveBeenCalledOnce();
    await server.start();
    const stopped: PromiseWithResolvers<void> = Promise.withResolvers();
    runtime.stop.mockReturnValueOnce(stopped.promise);
    const closing = server.close();
    const restarting = server.start();
    await Promise.resolve();
    expect(runtime.connect).toHaveBeenCalledTimes(2);
    stopped.resolve();
    await Promise.all([closing, restarting]);
    expect(runtime.connect).toHaveBeenCalledTimes(3);
    await server.close();
    expect(runtime.close).toHaveBeenCalledTimes(3);
  });
});
