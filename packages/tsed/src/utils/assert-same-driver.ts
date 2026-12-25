import { ConnectionError, MonqueError } from "@monque/core";
import type { Monque } from "@monque/core";

const UNUSED_JOB_ID = "000000000000000000000000";

/**
 * Check that the database accepts the `ObjectId` class of Monque. A Mongoose connection can come from
 * another copy of the MongoDB driver, and BSON types only work within one major version.
 */
export const assertSameDriver = async function assertSameDriver(
  monque: Pick<Monque, "getJob">,
): Promise<void> {
  try {
    await monque.getJob(UNUSED_JOB_ID);
  } catch (error) {
    if (
      error instanceof ConnectionError &&
      error.cause instanceof Error &&
      error.cause.name === "BSONVersionError"
    ) {
      throw new MonqueError(
        "The database uses another major version of the MongoDB driver than Monque. " +
          "Install a `mongodb` version with the same major version as the driver of the database, for example the one of Mongoose.",
        { cause: error },
      );
    }

    throw error;
  }
};
