import * as fc from "fast-check";
import { BSON, ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { boundPayloadSize } from "@/scheduler/payload-size.js";

const { payload } = fc.letrec<{ payload: unknown }>((tie) => ({
  payload: fc.oneof(
    { maxDepth: 4 },
    fc.string({ unit: "binary" }),
    fc.double(),
    fc.boolean(),
    fc.constantFrom(null, undefined),
    fc.date(),
    fc.array(tie("payload"), { maxLength: 12 }),
    fc.dictionary(fc.stringMatching(/^[^\0]*$/u), tie("payload")),
  ),
}));

describe(boundPayloadSize, () => {
  it("is never below the exact size of plain data", async () => {
    await fc.assert(
      fc.property(payload, (data) => {
        expect(boundPayloadSize(data)).toBeGreaterThanOrEqual(BSON.calculateObjectSize({ data }));
      }),
    );
  });

  it.each([new ObjectId(), Buffer.alloc(1), new Map(), 1n, { toBSON: () => "x".repeat(1000) }])(
    "leaves %s to an exact measurement",
    (data) => {
      expect(boundPayloadSize({ list: [data] })).toBe(Infinity);
    },
  );
});
