import type { MockInstance } from "vite-plus/test";

/** Test doubles are ordinary functions and never require a native method receiver. */
export type MockFunction<T extends NonNullable<Parameters<MockInstance["mockImplementation"]>[0]>> =
  (...args: Parameters<T>) => ReturnType<T>;
