interface ApiReference {
  package: string;
  /** The entry of the package, if it is not the main one. */
  entry?: string;
  /** The folder of the pages. */
  output: string;
  label: string;
}

export const apiReferences: ApiReference[] = [
  { package: "core", output: "api", label: "Core API" },
  { package: "effect", output: "api-effect", label: "Effect API" },
  { package: "tsed", output: "api-tsed", label: "Ts.ED API" },
  { package: "management", output: "api-management", label: "Management API" },
  {
    package: "management",
    entry: "contract",
    output: "api-management-contract",
    label: "Management Contract API",
  },
  {
    package: "management-express",
    output: "api-management-express",
    label: "Management Express API",
  },
  { package: "management-effect", output: "api-management-effect", label: "Management Effect API" },
  { package: "dashboard", output: "api-dashboard", label: "Dashboard API" },
  { package: "dashboard-express", output: "api-dashboard-express", label: "Dashboard Express API" },
  { package: "dashboard-effect", output: "api-dashboard-effect", label: "Dashboard Effect API" },
];

/** The name that you import the content of an API page from. */
export const moduleOf = (id: string): string | undefined => {
  const reference = apiReferences.find(({ output }) => id.startsWith(`${output}/`));

  return reference && ["@monque", reference.package, reference.entry].filter(Boolean).join("/");
};
