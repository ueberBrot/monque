import { isPrerelease } from "./versions";

/** The packages of a prerelease have the tag `next` on npm. */
export const withTag = (packages: string, base: string): string =>
  isPrerelease(base) ? packages.replaceAll(/@monque\/[a-z-]+(?!\S)/gu, "$&@next") : packages;
