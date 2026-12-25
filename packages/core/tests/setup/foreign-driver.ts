/** The same error as thrown by another installed copy of the driver, for example that of Mongoose. */
export const fromOtherDriver = (error: Error): Error =>
  Object.defineProperties(new Error(error.message), {
    ...Object.getOwnPropertyDescriptors(error),
    name: { value: error.name },
  });
