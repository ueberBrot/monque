import { useTanStackTableDevtools } from "@tanstack/react-table-devtools";

import type { JobsTableInstance } from "./jobs-table-features.js";

/** Register the table with the development-only devtools panel. */
const JobsTableDevtools = ({ table }: { readonly table: JobsTableInstance }): null => {
  useTanStackTableDevtools(table);

  return null;
};

export { JobsTableDevtools };
