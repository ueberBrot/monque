type ErrorRuntime = Omit<ErrorConstructor, "captureStackTrace"> & {
  captureStackTrace?: ErrorConstructor["captureStackTrace"];
};

const hasStackCapture = (
  runtime: ErrorRuntime,
): runtime is ErrorRuntime & Pick<ErrorConstructor, "captureStackTrace"> =>
  typeof runtime.captureStackTrace === "function";

/** Leave the constructors out of the stack. Not every JavaScript runtime can do this. */
export const captureErrorStack = (
  error: Error,
  boundary: NonNullable<Parameters<typeof Error.captureStackTrace>[1]>,
): void => {
  if (hasStackCapture(Error)) {
    Error.captureStackTrace(error, boundary);
  }
};
