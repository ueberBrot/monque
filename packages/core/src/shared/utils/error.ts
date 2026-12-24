/** Return an `Error` as it is, and turn any other thrown value into one. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JavaScript can throw any value.
export const toError = (value: unknown): Error => {
  if (value instanceof Error) {
    return value;
  }

  try {
    return new Error(String(value));
  } catch (conversionError) {
    const detail =
      conversionError instanceof Error ? conversionError.message : "unknown conversion failure";

    return new Error(`Unserializable value (${detail})`);
  }
};
