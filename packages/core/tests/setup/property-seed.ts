import * as fc from "fast-check";

const value = process.env["PROPERTY_SEED"] ?? "42";
const seed = Number(value);

if (value.trim() === "" || !Number.isInteger(seed)) {
  throw new TypeError("PROPERTY_SEED must be an integer");
}

fc.configureGlobal({ seed });
