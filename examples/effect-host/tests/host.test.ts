import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import type { ManagementContract } from "@monque/management/contract";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import { MongoDBContainer } from "@testcontainers/mongodb";
import type { StartedMongoDBContainer } from "@testcontainers/mongodb";
import * as Predicate from "effect/Predicate";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { launchHost } from "./process.js";

const viewer = { authorization: `Basic ${Buffer.from("viewer:viewer-secret").toString("base64")}` };

const operator = {
  authorization: `Basic ${Buffer.from("operator:operator-secret").toString("base64")}`,
};

describe("Effect host", () => {
  let container: StartedMongoDBContainer;
  let processHost: ReturnType<typeof launchHost>;
  let url: string;
  let jobId: string;
  let databaseName: string;

  const start = async (env: Record<string, string> = {}) => {
    databaseName = `host_${randomUUID().replaceAll("-", "")}`;
    processHost = launchHost({
      MONGO_URI: `${container.getConnectionString()}?directConnection=true`,
      MONGO_DATABASE: databaseName,
      ...env,
    });
    await vi.waitUntil(() => processHost.output().includes("Dashboard: "), { timeout: 15_000 });

    const match =
      /Dashboard: (?<url>http:\/\/127.0.0.1:\d+)\/custom\/ui; Job: (?<job>[a-f\d]{24})/u.exec(
        processHost.output(),
      );

    url = match?.groups?.["url"] ?? "";
    jobId = match?.groups?.["job"] ?? "";
  };

  const rpc = (headers = operator): RouterContractClient<ManagementContract> =>
    createORPCClient(new RPCLink({ origin: url, url: "/custom/control/rpc", headers }));

  const changePriority = async (headers: Record<string, string>, body: string) => {
    const response = await fetch(`${url}/custom/control/api/v1/jobs/${jobId}/actions/priority`, {
      body,
      method: "POST",
      headers: { ...operator, "content-type": "application/json", ...headers },
    });

    return response.status;
  };

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:8").start();
  });

  afterAll(async () => {
    await container?.stop();
  });

  describe("requests", () => {
    beforeAll(async () => {
      await start();
    });

    afterAll(async () => {
      await processHost.stop();
    });

    it.each(["/custom/ui", "/custom/control/api/v1/jobs", "/custom/control/rpc/jobs"])(
      "asks for credentials on %s",
      async (path) => {
        const response = await fetch(`${url}${path}`);
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain('Basic realm="Monque"');
      },
    );

    it("stores the receipt of the Job", async () => {
      const client = new MongoClient(`${container.getConnectionString()}?directConnection=true`);

      try {
        await client.connect();
        await expect
          .poll(
            async () =>
              await client
                .db(databaseName)
                .collection<{ _id: string; processed: boolean }>("receipts")
                .countDocuments({ _id: jobId, processed: true }),
          )
          .toBe(1);
      } finally {
        await client.close();
      }
    });

    it("lets a viewer read and an operator change Jobs, but nobody delete them", async () => {
      const params = { id: jobId };
      await expect(rpc(viewer).job({ params })).resolves.toMatchObject({ id: jobId });
      await expect(rpc(viewer).cancelJob({ params })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(rpc().setJobPriority({ params, body: { priority: 1 } })).rejects.toMatchObject({
        code: "CONFLICT",
      });
      await expect(rpc().deleteJob({ params })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("rejects other origins and large bodies", async () => {
      await expect(
        changePriority({ origin: "https://untrusted.example" }, '{"priority":1}'),
      ).resolves.toBe(403);
      await expect(
        changePriority({}, JSON.stringify({ priority: "a".repeat(70_000) })),
      ).resolves.toBe(413);
    });

    it("shows a Job to a viewer and pauses the instance for an operator", async () => {
      const browser = await chromium.launch();

      try {
        const context = await browser.newContext({
          httpCredentials: { username: "viewer", password: "viewer-secret" },
        });

        const page = await context.newPage();
        await page.goto(`${url}/custom/ui/jobs/${jobId}`);
        await page.getByRole("heading", { name: "receipt", exact: true }).waitFor();
        await context.close();

        const operatorContext = await browser.newContext({
          httpCredentials: { username: "operator", password: "operator-secret" },
        });

        const operatorPage = await operatorContext.newPage();
        await operatorPage.goto(`${url}/custom/ui/health`);

        await Promise.all([
          operatorPage.waitForResponse(
            (response) =>
              response.url().endsWith("/rpc/pauseProcessing") && response.status() === 200,
          ),
          operatorPage.getByRole("button", { name: "Pause instance", exact: true }).click(),
        ]);
        await operatorPage.getByRole("button", { name: "Resume instance", exact: true }).waitFor();
        const state = await rpc().processingState();
        expect(state.paused).toBe(true);
      } finally {
        await browser.close();
      }
    });
  });

  describe("lifecycle", () => {
    afterEach(async () => {
      await processHost?.stop();
    });

    it("rejects changes in read-only mode", async () => {
      await start({ READ_ONLY: "true" });
      await expect(rpc().cancelJob({ params: { id: jobId } })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    });

    it("finishes an open request before it releases the shared resources", async () => {
      await start();
      const socket = connect(Number(new URL(url).port), "127.0.0.1");
      const closed = once(socket, "close");
      socket.on("error", () => {
        /* Shutdown may reset the unfinished upload. */
      });
      await once(socket, "connect");
      socket.write(
        `POST /custom/control/api/v1/jobs/${jobId}/actions/priority HTTP/1.1\r\nHost: ${new URL(url).host}\r\nAuthorization: ${operator.authorization}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`,
      );
      socket.resume();
      await expect.poll(() => processHost.output()).toContain("Request started");
      await processHost.stop();
      await closed;
      expect(processHost.output()).toMatch(
        /Request finished[\s\S]*Released HTTP[\s\S]*Released Monque[\s\S]*Released MongoDB/u,
      );
    });

    it("releases Monque and MongoDB when its port is in use", async () => {
      const occupied = createServer();
      occupied.listen(0, "127.0.0.1");
      await once(occupied, "listening");
      const address = occupied.address();

      if (address === null || Predicate.isString(address)) {
        throw new Error("Expected TCP");
      }

      try {
        processHost = launchHost(
          {
            MONGO_URI: `${container.getConnectionString()}?directConnection=true`,
            MONGO_DATABASE: `failure_${randomUUID()}`,
            PORT: String(address.port),
          },
          "tests/recovered-startup.ts",
        );
        await expect
          .poll(() => processHost.output(), { timeout: 20_000 })
          .toMatch(/Released Monque[\s\S]*Released MongoDB[\s\S]*Startup recovered/u);
      } finally {
        occupied.close();
      }
    });

    it("closes the MongoDB client when the connection fails", async () => {
      processHost = launchHost({ MONGO_URI: "mongodb://127.0.0.1:1/?directConnection=true" });
      await processHost.exited;
      expect(processHost.child.exitCode).not.toBe(0);
      expect(processHost.output()).toContain("Released MongoDB");
      expect(processHost.output()).not.toContain("Dashboard:");
    });

    it("exports the spans and releases the tracer last", async () => {
      await start({ MONQUE_TRACING: "true" });
      await processHost.stop();
      expect(processHost.output()).toContain("monque.intake.enqueue");
      expect(processHost.output()).toMatch(
        /Released HTTP[\s\S]*Released Monque[\s\S]*Released MongoDB[\s\S]*Released telemetry/u,
      );
    });
  });
});
