/**
 * `@monque/tsed` - Database Resolution Utility
 *
 * Multi-strategy database resolution for flexible MongoDB connection handling.
 */

import { ConnectionError } from "@monque/core";
import { nameOf } from "@tsed/core";
import type { InjectorService } from "@tsed/di";
import type { Db } from "mongodb";

import type { MonqueTsedConfig } from "@/config";

import type { MongooseService } from "./guards.js";
import { isDatabase, isMongooseConnection, isMongooseService } from "./guards.js";

const describeToken = (token: MonqueTsedConfig["dbToken"]) =>
  nameOf(token) || "a token without a name";

const resolveMongooseDatabase = (
  service: MongooseService,
  config: MonqueTsedConfig,
): Db | undefined => {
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

  return connection.db ?? undefined;
};

/**
 * Resolve the MongoDB database instance from the configuration.
 *
 * Supports three resolution strategies:
 * 1. **Direct `db`**: Returns the provided Db instance directly
 * 2. **Factory `dbFactory`**: Calls the factory function (supports async)
 * 3. **DI Token `dbToken`**: Resolves the Db from the DI container
 *
 * @param config - The Monque configuration containing database settings
 * @param injector - Container that resolves `dbToken`
 * @returns The resolved MongoDB Db instance
 * @throws {ConnectionError} if no database strategy is provided or if DI resolution fails
 */
export const resolveDatabase = async function resolveDatabase(
  config: MonqueTsedConfig,
  injector: Pick<InjectorService, "get">,
): Promise<Db> {
  if (config.db) {
    return config.db;
  }

  if (config.dbFactory) {
    return await config.dbFactory();
  }

  if (config.dbToken === undefined || config.dbToken === "") {
    throw new ConnectionError(
      "MonqueTsedConfig requires 'db', 'dbFactory', or 'dbToken' to be set",
    );
  }

  const resolved: unknown = injector.get(config.dbToken);

  if (resolved === undefined || resolved === null) {
    throw new ConnectionError(
      `Could not resolve database from token: ${describeToken(config.dbToken)}. ` +
        "Make sure the provider is registered in the DI container.",
    );
  }

  // A connection also has a `get` method, which reads its options.
  if (isMongooseConnection(resolved)) {
    return resolved.db;
  }

  if (isMongooseService(resolved)) {
    const db = resolveMongooseDatabase(resolved, config);

    if (db !== undefined) {
      return db;
    }
  }

  if (!isDatabase(resolved)) {
    throw new ConnectionError(
      `Resolved value from token "${describeToken(config.dbToken)}" does not appear to be a valid MongoDB Db instance.`,
    );
  }

  return resolved;
};
