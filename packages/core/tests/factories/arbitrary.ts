import * as fc from "fast-check";
import { ObjectId } from "mongodb";

export const objectId = () =>
  fc.uint8Array({ minLength: 12, maxLength: 12 }).map((bytes) => new ObjectId(bytes));
