import type { MonqueOptions } from "@monque/core";
import type { TokenProvider } from "@tsed/di";
import type { Db } from "mongodb";

export interface MongooseConnection {
  /** Not typed as `Db`, because Mongoose can bring its own version of the MongoDB driver. */
  readonly db?: object | undefined;
}

export interface MongooseService {
  readonly get: (id?: string) => MongooseConnection | undefined;
}

/**
 * The `monque` configuration of a Ts.ED application: the scheduler options, and exactly one of `db`,
 * `dbFactory` or `dbToken`.
 *
 * @example
 * ```typescript
 * @Configuration({
 *   imports: [MonqueModule],
 *   monque: {
 *     dbFactory: async () => {
 *       await client.connect();
 *       return client.db("my-app");
 *     },
 *     defaultWorkerConcurrency: 5,
 *   },
 * })
 * export class Server {}
 * ```
 */
export interface MonqueTsedConfig extends MonqueOptions {
  /**
   * If `false`, the module does nothing, and the methods of `MonqueService` throw.
   * @default true
   */
  enabled?: boolean;

  /** Database of a client that is connected. */
  db?: Db;

  /** Returns the database. The module calls it once when the application starts. */
  dbFactory?: () => Promise<Db> | Db;

  /**
   * Token of a provider that returns the database, a Mongoose connection, or the `MongooseService` of
   * `@tsed/mongoose`.
   */
  dbToken?: TokenProvider<Db | MongooseConnection | MongooseService>;

  /**
   * ID of the connection to use if `dbToken` is `MongooseService`.
   * @default "default"
   */
  mongooseConnectionId?: string;

  /**
   * If `true`, this application only adds and reads jobs. It registers no workers, adds no `@Cron` jobs
   * and does not start the scheduler.
   * @default false
   */
  disableJobProcessing?: boolean;
}

declare global {
  namespace TsED {
    interface Configuration {
      /** Configuration of `@monque/tsed`. */
      monque?: MonqueTsedConfig;
    }
  }
}
