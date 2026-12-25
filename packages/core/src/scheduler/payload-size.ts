/** Bytes of the type, the end of the key and the largest value of a fixed size. */
const FIELD_SIZE = 32;

/** UTF-8 needs at most three bytes for each code unit of a string. */
const BYTES_PER_CODE_UNIT = 3;

/**
 * An upper bound for the BSON size of plain data, and `Infinity` for anything else. It takes a
 * fraction of the time that the exact size takes.
 */
/* oxlint-disable anti-slop/no-runtime-typeof -- The size depends on nothing but the representation. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A payload can hold any value.
export const boundPayloadSize = (value: unknown): number => {
  if (typeof value === "string") {
    return FIELD_SIZE + value.length * BYTES_PER_CODE_UNIT;
  }

  if (typeof value === "number" || typeof value === "boolean" || (value ?? null) === null) {
    return FIELD_SIZE;
  }

  if (Array.isArray(value)) {
    let size = FIELD_SIZE;

    for (const element of value) {
      size += FIELD_SIZE + boundPayloadSize(element);
    }

    return size;
  }

  if (typeof value !== "object" || value === null || "toBSON" in value) {
    return Infinity;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  if (prototype === Date.prototype) {
    return FIELD_SIZE;
  }

  if (prototype !== Object.prototype) {
    return Infinity;
  }

  let size = FIELD_SIZE;

  for (const [key, field] of Object.entries(value)) {
    size += key.length * BYTES_PER_CODE_UNIT + boundPayloadSize(field);
  }

  return size;
};
