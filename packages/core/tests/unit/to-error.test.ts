import { describe, expect, it, vi } from "vite-plus/test";

import { toError } from "@/shared";

const throwing = (value: Error | string) => ({
  toString: vi.fn<() => string>().mockThrow(value),
});

describe(toError, () => {
  it("returns an Error as it is", () => {
    const error = new TypeError("type error");
    expect(toError(error)).toBe(error);
  });

  it.each<{ value: unknown; message: string }>([
    { value: "something went wrong", message: "something went wrong" },
    { value: 42, message: "42" },
    { value: false, message: "false" },
    { value: undefined, message: "undefined" },
    { value: null, message: "null" },
    { value: { code: "FAIL" }, message: "[object Object]" },
    { value: { toString: () => "custom message" }, message: "custom message" },
    {
      value: throwing(new Error("broken toString")),
      message: "Unserializable value (broken toString)",
    },
    {
      value: throwing("no Error"),
      message: "Unserializable value (unknown conversion failure)",
    },
  ])('turns any other value into an Error "$message"', ({ value, message }) => {
    expect(toError(value)).toStrictEqual(new Error(message));
  });
});
