export const isString = (value: unknown): value is string => typeof value === "string";

export const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
