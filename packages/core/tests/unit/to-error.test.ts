import { describe, expect, it } from "vite-plus/test";

import { toError } from "@/shared";

describe(toError, () => {
  it("returns an Error as it is", () => {
    const error = new TypeError("type error");
    expect(toError(error)).toBe(error);
  });

  it.each<{ value: unknown; message: string }>([
    { value: "something went wrong", message: "something went wrong" },
    { value: undefined, message: "undefined" },
    {
      value: {
        toString: () => {
          throw new Error("broken toString");
        },
      },
      message: "Unserializable value (broken toString)",
    },
  ])('turns any other value into an Error "$message"', ({ value, message }) => {
    expect(toError(value)).toStrictEqual(new Error(message));
  });
});
