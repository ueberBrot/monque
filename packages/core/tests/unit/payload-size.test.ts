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
    fc.constant(new ObjectId()),
    fc.array(tie("payload"), { maxLength: 12 }),
    fc.dictionary(fc.stringMatching(/^[^\0]*$/u), tie("payload"), { noNullPrototype: true }),
  ),
}));

describe(boundPayloadSize, () => {
  it("is never below the exact size of plain data", async () => {
    await fc.assert(
      fc.property(payload, (data) => {
        const { length } = BSON.serialize({ data }, { ignoreUndefined: false });
        const bound = boundPayloadSize(data);
        expect(bound).toBeGreaterThanOrEqual(length);
        expect(bound).toBeLessThan(Infinity);
      }),
    );
  });

  it.each([new Int8Array(1), Buffer.alloc(1), new Map(), 1n, { toBSON: () => "x".repeat(1000) }])(
    "leaves %s to an exact measurement",
    (data) => {
      expect(boundPayloadSize({ list: [data] })).toBe(Infinity);
    },
  );
});
