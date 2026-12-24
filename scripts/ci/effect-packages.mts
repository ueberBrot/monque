/** Whether a package is Effect, belongs to it, or needs it. */
export const isEffectPackage = (name: string): boolean =>
  /^(?:effect|@effect\/.+|@orpc\/effect|@monque\/(?:.+-)?effect)$/u.test(name);

/** The versions of each catalog. The default catalog has the name `""`. */
export type Catalogs = Record<string, Record<string, string>>;

/** The package behind a dependency, also for an alias such as `npm:effect@4.2.1` in a catalog. */
export const resolveAlias = (name: string, range: string, catalogs: Catalogs): string => {
  const version = range.startsWith("catalog:")
    ? catalogs[range.slice("catalog:".length)]?.[name]
    : range;

  return /(?<=^npm:)@?[^@]+/u.exec(version ?? "")?.[0] ?? name;
};
