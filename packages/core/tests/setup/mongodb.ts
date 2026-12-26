import { MongoClient } from "mongodb";
import { inject } from "vite-plus/test";

let client: MongoClient | undefined;

/** One client for the whole test file. It connects at its first command. */
export const getMongoClient = (): MongoClient => {
  client ??= new MongoClient(inject("coreMongoUri"), { directConnection: true });

  return client;
};

/** Called after the file's suites have stopped schedulers and dropped their databases. */
export const closeMongoDb = async (): Promise<void> => {
  await client?.close();
  client = undefined;
};

declare module "vitest" {
  export interface ProvidedContext {
    coreMongoUri: string;
  }
}
