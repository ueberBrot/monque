import type { JobDto } from "@monque/management/contract";
import { columnVisibilityFeature, rowSelectionFeature, tableFeatures } from "@tanstack/react-table";
import type { Table } from "@tanstack/react-table";

export const features = tableFeatures({
  rowSelectionFeature,
  columnVisibilityFeature,
});

export type JobsTableInstance = Table<typeof features, JobDto>;
