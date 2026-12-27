import { PlatformTest } from "@tsed/platform-http/testing";
import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { MongoClient as MongoClient8 } from "mongodb-8";
import { createConnection } from "mongoose";
import type { Connection } from "mongoose";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { MonqueModule, MonqueService } from "@/index";

import { getMongoUrl } from "./helpers/mongo-container.js";
import { Server } from "./helpers/test-server.js";

describe("database token", () => {
  let client: MongoClient;
  let db: Db;
  let connection: Connection;

  beforeEach(async () => {
    const dbName = `token_${crypto.randomUUID()}`;
    client = await MongoClient.connect(getMongoUrl(), { directConnection: true });
    db = client.db(dbName);
    connection = createConnection(getMongoUrl(), { dbName, directConnection: true });
    await connection.asPromise();
  });

  afterEach(async () => {
    await PlatformTest.reset();
    await db.dropDatabase();
    await connection.close();
    await client.close();
  });

  it.each([
    { source: "a native database", provide: () => db },
    { source: "a Mongoose connection", provide: () => connection },
    {
      source: "the selected connection of a Mongoose service",
      provide: () => ({ get: (id: string) => (id === "reports" ? connection : null) }),
    },
  ])("stores jobs through $source", async ({ provide }) => {
    const dbToken = Symbol("DATABASE");

    const bootstrap = PlatformTest.bootstrap(Server, {
      imports: [MonqueModule, { token: dbToken, use: provide() }],
      monque: { dbToken, mongooseConnectionId: "reports", disableJobProcessing: true },
    });

    await bootstrap();
    await PlatformTest.get<MonqueService>(MonqueService).enqueue("receipt", {});

    await expect(db.collection("monque_jobs").countDocuments()).resolves.toBe(1);
  });

  it("does not start with a database of another major version of the driver", async () => {
    const otherClient = await MongoClient8.connect(getMongoUrl(), { directConnection: true });
    const dbToken = Symbol("DATABASE");

    const bootstrap = PlatformTest.bootstrap(Server, {
      imports: [MonqueModule, { token: dbToken, use: otherClient.db(db.databaseName) }],
      monque: { dbToken, disableJobProcessing: true },
    });

    try {
      await expect(bootstrap()).rejects.toThrow(
        "The database uses another major version of the MongoDB driver than Monque.",
      );
    } finally {
      await otherClient.close();
    }
  });
});
