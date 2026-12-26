import { useTanStackTableDevtools } from "@tanstack/react-table-devtools";

import type { JobsTableInstance } from "./jobs-table-features.js";

const JobsTableDevtools = ({ table }: { readonly table: JobsTableInstance }): null => {
  useTanStackTableDevtools(table);

  return null;
};

export { JobsTableDevtools };
