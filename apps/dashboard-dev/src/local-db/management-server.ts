import { Monque } from "@monque/core";
import type { ManagementSurface } from "@monque/management";
import { createManagementSurface } from "@monque/management";
import { MongoClient } from "mongodb";
import type { Collection, Document, WithId } from "mongodb";

import { DEFAULT_DATABASE_NAME, DEFAULT_MONGO_URI } from "../environment.js";
import { createManagementMiddleware } from "../management-middleware.js";
import { startDemoWorkload } from "./demo-workload.js";
import { createScenario, registerScenarioWorkers } from "./scenarios.js";

const COLLECTION_NAME = "monque_dashboard_jobs";
const SEED_MARKER_COLLECTION = "monque_dashboard_seed";
const SEED_VERSION = "2026-06-04-atlas-local-v1";
const MONGO_CONNECT_TIMEOUT_MS = 3000;

class LocalDbConnectionError extends Error {
  constructor(options: { readonly cause: unknown }) {
    super(
      [
        "Could not connect to dashboard dev MongoDB. Check MONQUE_DASHBOARD_DEV_MONGO_URI.",
        "Start it with: docker compose -f apps/dashboard-dev/compose.yml up -d",
      ].join(" "),
      { cause: options.cause },
    );
    this.name = "LocalDbConnectionError";
  }
}

interface LocalDbManagementServer {
  readonly middleware: ReturnType<typeof createManagementMiddleware>;
  readonly start: () => Promise<void>;
  readonly close: () => Promise<void>;
}

interface LocalDbRuntime {
  readonly client: MongoClient;
  readonly monque: Monque;
  readonly management: ManagementSurface;
}

type DashboardSeedJob = WithId<Document> & {
  readonly name: string;
  readonly uniqueKey: string;
};

const createSeedJobs = (): DashboardSeedJob[] =>
  [...createScenario("mixed"), ...createScenario("pagination")].map((job, index) => ({
    ...job,
    uniqueKey: `dashboard-dev-seed-${SEED_VERSION}-${index + 1}`,
  }));

const seedDashboardJobs = async (
  collection: Collection,
  markerCollection: Collection,
): Promise<void> => {
  const marker = await markerCollection.findOne({ version: SEED_VERSION });

  if (marker) {
    return;
  }

  const seedJobs = createSeedJobs();
  await collection.bulkWrite(
    seedJobs.map((job) => ({
      updateOne: {
        filter: {
          name: job.name,
          uniqueKey: job.uniqueKey,
        },
        update: {
          $setOnInsert: job,
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  await markerCollection.updateOne(
    { version: SEED_VERSION },
    { $set: { seededAt: new Date(), version: SEED_VERSION } },
    { upsert: true },
  );
};

const createLocalDbRuntime = async (options: {
  readonly mongoUri: string;
  readonly databaseName: string;
}): Promise<LocalDbRuntime> => {
  const client = new MongoClient(options.mongoUri, {
    connectTimeoutMS: MONGO_CONNECT_TIMEOUT_MS,
    serverSelectionTimeoutMS: MONGO_CONNECT_TIMEOUT_MS,
  });

  try {
    await client.connect();
  } catch (error) {
    await client.close();
    throw new LocalDbConnectionError({ cause: error });
  }

  const db = client.db(options.databaseName);

  const monque = new Monque(db, {
    collectionName: COLLECTION_NAME,
    defaultWorkerConcurrency: 2,
    statsCacheTtl: 0,
    pollInterval: 250,
    safetyPollInterval: 1000,
    maxAttempts: 2,
    baseRetryInterval: 1000,
  });

  try {
    await monque.initialize();
    registerScenarioWorkers(monque, db);
    await seedDashboardJobs(db.collection(COLLECTION_NAME), db.collection(SEED_MARKER_COLLECTION));
    await startDemoWorkload(monque);
  } catch (error) {
    try {
      await monque.stop();
    } finally {
      await client.close();
    }

    throw error;
  }

  return {
    client,
    monque,
    management: createManagementSurface({
      monque,
    }),
  };
};

const createLocalDbManagementServer = (options?: {
  readonly mongoUri?: string;
  readonly databaseName?: string;
}): LocalDbManagementServer => {
  const mongoUri = options?.mongoUri ?? DEFAULT_MONGO_URI;
  const databaseName = options?.databaseName ?? DEFAULT_DATABASE_NAME;
  let runtimePromise: Promise<LocalDbRuntime> | null = null;
  let closing: Promise<void> | null = null;

  const getRuntime = async (): Promise<LocalDbRuntime> => {
    if (closing) {
      await closing;
    }

    const createRuntime = async (): Promise<LocalDbRuntime> => {
      try {
        return await createLocalDbRuntime({ mongoUri, databaseName });
      } catch (error) {
        runtimePromise = null;
        throw error;
      }
    };

    runtimePromise ??= createRuntime();

    return await runtimePromise;
  };

  return {
    start: async () => {
      await getRuntime();
    },
    middleware: createManagementMiddleware(async (request) => {
      try {
        const runtime = await getRuntime();

        const rpc = new URL(request.url).pathname.startsWith("/api/rpc/");
        const handler = rpc ? runtime.management.rpcHandler : runtime.management.openApiHandler;

        const result = await handler.handle(request, {
          prefix: rpc ? "/api/rpc" : undefined,
          context: { managementContext: { source: "dashboard-dev-db" } },
        });

        return result.matched ? result.response : undefined;
      } catch (error) {
        if (error instanceof LocalDbConnectionError) {
          return Response.json(
            {
              error: "dashboard_dev_db_unavailable",
              message: error.message,
            },
            { status: 503 },
          );
        }

        throw error;
      }
    }),
    close: async () => {
      closing ??= (async () => {
        try {
          const runtime = await runtimePromise;

          if (runtime) {
            try {
              await runtime.monque.stop();
            } finally {
              await runtime.client.close();
            }
          }
        } finally {
          runtimePromise = null;
        }
      })();

      try {
        await closing;
      } finally {
        closing = null;
      }
    },
  };
};

export { createLocalDbManagementServer, createSeedJobs };
