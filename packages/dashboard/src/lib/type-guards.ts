export const isString = (value: unknown): value is string => typeof value === "string";

export const isBigInt = (value: unknown): value is bigint => typeof value === "bigint";

/** Arrays and plain objects keep their content in their keys. A `Date`, `Map` or `Set` does not. */
export const isJsonContainer = (value: unknown): value is object => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
};
