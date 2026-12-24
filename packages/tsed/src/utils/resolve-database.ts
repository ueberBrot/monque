import { ConnectionError, MonqueError } from "@monque/core";
import { nameOf } from "@tsed/core";
import type { InjectorService } from "@tsed/di";
import type { Db } from "mongodb";

import type { MonqueTsedConfig } from "@/config";

import { isDatabase, isMongooseConnection, isMongooseService } from "./guards.js";
import type { MongooseConnection, MongooseService } from "./guards.js";

const describeToken = (token: MonqueTsedConfig["dbToken"]) =>
  nameOf(token) || "a token without a name";

const findMongooseConnection = (
  service: MongooseService,
  config: MonqueTsedConfig,
): MongooseConnection => {
  const connectionId =
    config.mongooseConnectionId === undefined || config.mongooseConnectionId === ""
      ? "default"
      : config.mongooseConnectionId;

  const connection = service.get(connectionId);

  if (!connection) {
    throw new ConnectionError(
      `MongooseService resolved from token "${describeToken(config.dbToken)}" returned no connection for ID "${connectionId}". ` +
        "Ensure the connection ID is correct and the connection is established.",
    );
  }

  return connection;
};

/** Find the database of the configuration. The container resolves `dbToken`. */
export const resolveDatabase = async function resolveDatabase(
  config: MonqueTsedConfig,
  injector: Pick<InjectorService, "get">,
): Promise<Db> {
  if ([config.db, config.dbFactory, config.dbToken].filter(Boolean).length > 1) {
    throw new MonqueError(
      "MonqueTsedConfig accepts only one of 'db', 'dbFactory', or 'dbToken' - multiple were provided",
    );
  }

  if (config.db) {
    return config.db;
  }

  if (config.dbFactory) {
    return await config.dbFactory();
  }

  if (config.dbToken === undefined || config.dbToken === "") {
    throw new MonqueError(
      "MonqueTsedConfig requires exactly one of 'db', 'dbFactory', or 'dbToken' to be set",
    );
  }

  const resolved: unknown = injector.get(config.dbToken);

  if (resolved === undefined || resolved === null) {
    throw new ConnectionError(
      `Could not resolve database from token: ${describeToken(config.dbToken)}. ` +
        "Make sure the provider is registered in the DI container.",
    );
  }

  let db = resolved;

  // A Mongoose connection also has a `get` method, so it looks like a MongooseService.
  if (isMongooseConnection(resolved)) {
    ({ db } = resolved);
  } else if (isMongooseService(resolved)) {
    ({ db } = findMongooseConnection(resolved, config));
  }

  if (!isDatabase(db)) {
    throw new ConnectionError(
      `Resolved value from token "${describeToken(config.dbToken)}" does not appear to be a valid MongoDB Db instance.`,
    );
  }

  return db;
};
