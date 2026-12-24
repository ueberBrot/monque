import type { Db } from "mongodb";

// @tsed/mongoose is optional, so these guards check the shape and import no class.

export interface MongooseConnection {
  db: Db;
}

export interface MongooseService {
  readonly get: (id?: string) => MongooseConnection | undefined;
}

export const isMongooseService = function isMongooseService(
  value: unknown,
): value is MongooseService {
  return (
    typeof value === "object" && value !== null && "get" in value && typeof value.get === "function"
  );
};

/** Check for the `collection` method of a native MongoDB database. */
export const isDatabase = (value: unknown): value is Db =>
  typeof value === "object" &&
  value !== null &&
  "collection" in value &&
  typeof value.collection === "function";

export const isMongooseConnection = function isMongooseConnection(
  value: unknown,
): value is MongooseConnection {
  return typeof value === "object" && value !== null && "db" in value && isDatabase(value.db);
};
