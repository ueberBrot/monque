/** Require a database result or observed event before checking its fields. */
export const requireValue = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) {
    throw new Error("Expected a database result or observed value");
  }

  return value;
};
