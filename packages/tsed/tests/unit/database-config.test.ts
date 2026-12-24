import { ConnectionError, MonqueError } from "@monque/core";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Configuration, InjectorService, LOGGER } from "@tsed/di";
import { Db } from "mongodb";
import { createConnection } from "mongoose";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueTsedConfig } from "@/index";
import { MonqueModule, MonqueService } from "@/index";

interface Startup {
  readonly config: MonqueTsedConfig;
  /** Value that the container returns for `dbToken`. */
  readonly resolved?: unknown;
}

const initialize = async ({ config, resolved }: Startup): Promise<void> => {
  const module = new MonqueModule(
    fromPartial<InjectorService>({
      get: vi.fn<InjectorService["get"]>().mockReturnValue(resolved),
    }),
    new MonqueService(),
    fromPartial<LOGGER>({ error: vi.fn<LOGGER["error"]>() }),
    fromPartial<Configuration>({ get: vi.fn<Configuration["get"]>().mockReturnValue(config) }),
  );

  await module.$onInit();
};

class JobsDatabase extends Db {}

describe("database configuration", () => {
  it("requires a database source", async () => {
    await expect(initialize({ config: {} })).rejects.toThrow(
      new MonqueError(
        "MonqueTsedConfig requires exactly one of 'db', 'dbFactory', or 'dbToken' to be set",
      ),
    );
  });

  it("rejects more than one database source", async () => {
    await expect(
      initialize({ config: { dbFactory: vi.fn<() => never>(), dbToken: "DATABASE" } }),
    ).rejects.toThrow(
      new MonqueError(
        "MonqueTsedConfig accepts only one of 'db', 'dbFactory', or 'dbToken' - multiple were provided",
      ),
    );
  });

  it("forwards a database factory failure", async () => {
    const failure = new Error("Connection failed");
    const dbFactory = vi.fn<NonNullable<MonqueTsedConfig["dbFactory"]>>();
    dbFactory.mockRejectedValue(failure);

    await expect(initialize({ config: { dbFactory } })).rejects.toBe(failure);
  });

  it.each([undefined, null])("reports a token that resolves to %j", async (resolved) => {
    await expect(initialize({ config: { dbToken: "DATABASE" }, resolved })).rejects.toThrow(
      new ConnectionError(
        "Could not resolve database from token: DATABASE. Make sure the provider is registered in the DI container.",
      ),
    );
  });

  it.each([
    ["class", JobsDatabase, "JobsDatabase"],
    ["symbol", Symbol("DATABASE"), "DATABASE"],
    ["nameless symbol", Symbol(""), "a token without a name"],
  ])("reports the name of a %s token", async (_kind, dbToken, name) => {
    await expect(initialize({ config: { dbToken } })).rejects.toThrow(
      `Could not resolve database from token: ${name}. `,
    );
  });

  it("reports a missing Mongoose connection", async () => {
    const service = { get: () => null };

    await expect(
      initialize({
        config: { dbToken: "MONGOOSE", mongooseConnectionId: "reports" },
        resolved: service,
      }),
    ).rejects.toThrow(
      'MongooseService resolved from token "MONGOOSE" returned no connection for ID "reports"',
    );
  });

  it.each([undefined, ""])("uses the default Mongoose connection for the ID %j", async (id) => {
    await expect(
      initialize({
        config: { dbToken: "MONGOOSE", ...(id !== undefined && { mongooseConnectionId: id }) },
        resolved: { get: () => null },
      }),
    ).rejects.toThrow('returned no connection for ID "default"');
  });

  it.each([
    42,
    "database",
    { databaseName: "jobs" },
    { collection: "jobs" },
    { get: "connection" },
    { get: () => createConnection() },
    { db: null },
    { db: "jobs" },
    { db: {} },
    { db: { collection: "jobs" } },
  ])("rejects a token that resolves to %j", async (resolved) => {
    await expect(initialize({ config: { dbToken: "DATABASE" }, resolved })).rejects.toThrow(
      new ConnectionError(
        'Resolved value from token "DATABASE" does not appear to be a valid MongoDB Db instance.',
      ),
    );
  });
});
