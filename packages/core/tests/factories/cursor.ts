import { fromPartial } from "@total-typescript/shoehorn";
import type { AggregationCursor, Document, FindCursor } from "mongodb";

/** A cursor that only returns these documents. */
export const fakeCursor = (documents: readonly Document[]) =>
  fromPartial<FindCursor & AggregationCursor>({
    toArray: async () => await Promise.resolve([...documents]),
  });
