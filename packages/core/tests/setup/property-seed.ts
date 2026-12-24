import * as fc from "fast-check";

const seed = Number(process.env["PROPERTY_SEED"] ?? 42);

if (!Number.isInteger(seed)) {
  throw new TypeError("PROPERTY_SEED must be an integer");
}

fc.configureGlobal({ seed });
