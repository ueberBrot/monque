import * as Schema from "effect/Schema";
import { ObjectId } from "mongodb";

export const integer = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

export const objectIdBytes = Schema.Array(integer(0, 255)).check(Schema.isBetweenLength(12, 12));

export const toObjectId = (bytes: readonly number[]) => new ObjectId(Uint8Array.from(bytes));
