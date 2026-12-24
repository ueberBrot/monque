/** Like `Promise.all` over `run`, but with at most `limit` calls at once. */
export const mapConcurrently = async <A, B>(
  items: readonly A[],
  limit: number,
  run: (item: A) => Promise<B>,
): Promise<B[]> => {
  const results: B[] = [];
  const entries = items.entries();

  const takeEntries = async (): Promise<void> => {
    for (const [index, item] of entries) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Waiting here is what limits the calls.
      results[index] = await run(item);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, takeEntries));

  return results;
};
