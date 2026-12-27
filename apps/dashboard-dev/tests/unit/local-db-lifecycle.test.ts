import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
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
  stop: vi.fn<() => Promise<void>>(),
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
      initialize = vi.fn<() => Promise<void>>();
      stop = runtime.stop;
    },
  }),
);

vi.mock(import("@monque/management"), () =>
  fromPartial<typeof ManagementModule>({
    createManagementHandler: () => async () => {
      await Promise.resolve(undefined);
    },
  }),
);

vi.mock(import("../../src/local-db/scenarios.js"), () =>
  fromPartial<typeof ScenariosJsModule>({
    registerScenarioWorkers: vi.fn<() => void>(),
  }),
);

vi.mock(import("../../src/local-db/demo-workload.js"), () =>
  fromPartial<typeof DemoWorkloadJsModule>({ startDemoWorkload: vi.fn<() => Promise<void>>() }),
);

const databaseName = "monque_dashboard_dev";
const options = { mongoUri: "mongodb://localhost:27018", databaseName };

describe("local MongoDB server", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });
  it("keeps the credentials of the connection out of its error messages", async () => {
    const mongoUri = "mongodb://operator:private-password@localhost:27018";
    runtime.connect.mockRejectedValue(new Error(`Authentication failed for ${mongoUri}`));
    const server = createLocalDbManagementServer({ mongoUri, databaseName });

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

  it("connects again after a failed connection", async () => {
    runtime.connect.mockRejectedValueOnce(new Error("MongoDB unavailable"));
    const server = createLocalDbManagementServer(options);
    await expect(server.start()).rejects.toThrow("Could not connect");
    expect(runtime.close).toHaveBeenCalledOnce();
    await expect(server.start()).resolves.toBeUndefined();
    await server.close();
  });

  it("shares one startup and stops it when the server closes before it finishes", async () => {
    const connection: PromiseWithResolvers<void> = Promise.withResolvers();
    runtime.connect.mockReturnValue(connection.promise);
    const server = createLocalDbManagementServer(options);
    const running = Promise.all([server.start(), server.start(), server.close(), server.close()]);
    connection.resolve();
    await running;
    expect(runtime.connect).toHaveBeenCalledOnce();
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.close).toHaveBeenCalledOnce();
  });
});
