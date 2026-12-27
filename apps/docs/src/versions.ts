const NEXT = "/monque/next";

/** True for the docs of the prerelease, which have their own base path. */
export const isPrerelease = (base: string): boolean => base.startsWith(NEXT);

/** The docs of version 1. They are at the root until 2.0 is stable. */
export const versionOne = (base: string) => ({
  label: "Version 1",
  href: isPrerelease(base) ? "/monque/" : "/monque/v1/",
});
