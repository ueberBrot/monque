import { Schema } from "effect";
import { ObjectId } from "mongodb";

export const seed = process.env["MONQUE_TEST_SEED"] ?? "monque";

export const integer = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

export const objectIdBytes = Schema.Array(integer(0, 255)).check(Schema.isBetweenLength(12, 12));

export const toObjectId = (bytes: readonly number[]) => new ObjectId(Uint8Array.from(bytes));
