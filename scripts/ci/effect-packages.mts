/** Whether a package is Effect, belongs to it, or needs it. */
export const isEffectPackage = (name: string): boolean =>
  /^(?:effect|@effect\/.+|@orpc\/effect|@monque\/(?:.+-)?effect)$/u.test(name);

/** The package behind a dependency, also for an alias such as `npm:effect@4.2.1`. */
export const resolveAlias = (name: string, range: string): string =>
  /(?<=^npm:)@?[^@]+/u.exec(range)?.[0] ?? name;
