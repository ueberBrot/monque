import { PlatformTest } from "@tsed/platform-http/testing";
import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { MonqueModule, MonqueService } from "@/index";

import { getMongoUrl } from "./helpers/mongo-container.js";
import { Server } from "./helpers/test-server.js";

describe("database token", () => {
  let client: MongoClient;
  let db: Db;

  beforeEach(async () => {
    client = await MongoClient.connect(getMongoUrl(), { directConnection: true });
    db = client.db(`token_${crypto.randomUUID()}`);
  });

  afterEach(async () => {
    await PlatformTest.reset();
    await db.dropDatabase();
    await client.close();
  });

  it.each([
    { source: "a native database", provide: () => db },
    { source: "a Mongoose connection", provide: () => ({ db, get: () => null }) },
    {
      source: "the selected connection of a Mongoose service",
      provide: () => ({ get: (id: string) => (id === "reports" ? { db } : null) }),
    },
  ])("stores jobs through $source", async ({ provide }) => {
    const dbToken = Symbol("DATABASE");

    const bootstrap = PlatformTest.bootstrap(Server, {
      imports: [MonqueModule, { token: dbToken, use: provide() }],
      monque: { dbToken, mongooseConnectionId: "reports", disableJobProcessing: true },
    });

    await bootstrap();
    await PlatformTest.get<MonqueService>(MonqueService).now("receipt", {});

    await expect(db.collection("monque_jobs").countDocuments()).resolves.toBe(1);
  });
});
