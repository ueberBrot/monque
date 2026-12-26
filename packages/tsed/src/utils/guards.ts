import type { Db } from "mongodb";

import type { MongooseConnection, MongooseService } from "@/config";

// @tsed/mongoose is optional, so these guards check the shape and import no class.

export const isMongooseService = function isMongooseService(
  value: unknown,
): value is MongooseService {
  return (
    typeof value === "object" && value !== null && "get" in value && typeof value.get === "function"
  );
};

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
