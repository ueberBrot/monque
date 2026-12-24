import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { validateJobName, validateUniqueKey } from "@/shared";

const printable = fc.constantFrom("a", "Z", "0", "-", "*", "/", ":", ".", "é", "漢", "🎉");
const control = fc.constantFrom("\0", "\n", "\t", "\u001F", "\u007F", "\u0085");
const space = fc.constantFrom(" ", "\u00A0", "\u2028", "\u3000");

describe.each([
  {
    validate: validateJobName,
    field: "name",
    limit: 255,
    allowed: printable,
    forbidden: fc.oneof(control, space),
  },
  {
    validate: validateUniqueKey,
    field: "uniqueKey",
    limit: 1024,
    allowed: fc.oneof(printable, space),
    forbidden: control,
  },
])("$validate.name", ({ validate, field, limit, allowed, forbidden }) => {
  const failureOf = (value: string) => {
    try {
      validate(value);

      return null;
    } catch (error) {
      return error;
    }
  };

  const rejection = (value: string) => ({ field, value, name: "InvalidJobIdentifierError" });

  const values = fc
    .tuple(printable, fc.string({ unit: allowed, maxLength: 100 }))
    .map(([first, rest]) => first + rest);

  it("accepts printable characters", async () => {
    await fc.assert(
      fc.property(values, (value) => {
        expect(failureOf(value)).toBeNull();
      }),
    );
  });

  it("rejects a forbidden character at any position", async () => {
    await fc.assert(
      fc.property(values, forbidden, fc.nat(), (value, character, position) => {
        const index = position % (value.length + 1);
        const invalid = value.slice(0, index) + character + value.slice(index);
        expect(failureOf(invalid)).toMatchObject(rejection(invalid));
      }),
    );
  });

  it("rejects blank values", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: fc.oneof(space, control) }), (value) => {
        expect(failureOf(value)).toMatchObject(rejection(value));
      }),
    );
  });

  it(`accepts ${limit} characters, but not one more`, () => {
    const longest = "a".repeat(limit);
    expect(failureOf(longest)).toBeNull();
    expect(failureOf(`${longest}a`)).toMatchObject(rejection(`${longest}a`));
  });
});
