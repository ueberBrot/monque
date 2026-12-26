import { fromAny } from "@total-typescript/shoehorn";

/** An object that inherits `values`, like a class instance with getters. A spread copies none of them. */
export const inherited = <T extends object>(values: T): T => fromAny(Object.create(values));
