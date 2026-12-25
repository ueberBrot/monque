type PresentValues<T> = { [K in keyof T]?: NonNullable<T[K]> };

/** Copies the properties that have a value. Leaves out `null` and `undefined`. */
export const presentValues = <
  T extends Readonly<Record<string, string | number | Date | readonly string[] | null | undefined>>,
>(
  values: T,
): PresentValues<T> =>
  // SAFETY: The filter removes every value that `NonNullable` removes from the type.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.fromEntries` loses the keys.
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== null && value !== undefined),
  ) as PresentValues<T>;
