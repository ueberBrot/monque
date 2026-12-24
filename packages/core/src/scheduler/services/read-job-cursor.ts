/** Close the cursor after `read`, also when `read` fails or a cursor method throws. */
export const readJobCursor = async <T, C extends { readonly close: () => Promise<void> }>(
  cursor: C,
  read: (cursor: C) => Promise<T[]>,
): Promise<T[]> => {
  try {
    return await read(cursor);
  } finally {
    try {
      await cursor.close();
    } catch {
      // A failed close must not replace the result or the error of the read.
    }
  }
};
