import { setTimeout } from "node:timers/promises";
import { Monque } from "@monque/core";
import { DITest } from "@tsed/di";
import { $asyncEmit } from "@tsed/hooks";
import { PlatformTest } from "@tsed/platform-http/testing";
import { MongoClient } from "mongodb";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { JobController, Job as MonqueJob } from "@/index";

import { waitFor } from "../test-utils.js";
import { getMongoUrl } from "./helpers/mongo-container.js";
import { Server } from "./helpers/test-server.js";

const actions: string[] = [];

/** The hook that Ts.ED calls when it initializes a provider. */
const onInit = "$onInit";

@JobController("lifecycle")
class LifecycleJobs {
  async [onInit]() {
    await setTimeout(500);
    actions.push("providers initialized");
  }

  @MonqueJob("run")
  run() {
    actions.push("job started");
  }
}

const startPlatform = async (db: Db) => {
  const bootstrap = PlatformTest.bootstrap(Server, { imports: [LifecycleJobs], monque: { db } });

  await bootstrap();
};

const startContainer = async (db: Db) => {
  await DITest.create({ monque: { db } });
  await $asyncEmit("$afterInit");
};

describe("lifecycle", () => {
  let client: MongoClient;
  let db: Db;

  beforeEach(async () => {
    actions.length = 0;
    client = await MongoClient.connect(getMongoUrl(), { directConnection: true });
    db = client.db(`lifecycle_${crypto.randomUUID()}`);
  });

  afterEach(async () => {
    await PlatformTest.reset();
    await db.dropDatabase();
    await client.close();
  });

  it.each([
    { application: "a platform", start: startPlatform },
    { application: "an application without a platform", start: startContainer },
  ])("runs no job in $application before all providers are initialized", async ({ start }) => {
    const producer = new Monque(db);
    await producer.initialize();
    await producer.enqueue("lifecycle.run", {});
    await producer.dispose();

    await start(db);
    await waitFor(() => actions.includes("job started"));

    expect(actions).toStrictEqual(["providers initialized", "job started"]);
  });
});
