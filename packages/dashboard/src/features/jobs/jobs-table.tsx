import type { CapabilitiesDto, JobDto } from "@monque/management/contract";
import { Link } from "@tanstack/react-router";
import {
  columnVisibilityFeature,
  flexRender,
  rowPaginationFeature,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type {
  CellContext,
  ColumnDef,
  RowSelectionState,
  Table as TableInstance,
  Updater,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, MoreHorizontal } from "lucide-react";
import { createContext, lazy, Suspense, useContext } from "react";

import { JobStatusBadge } from "@/components/job-status-badge";
import { JobTimestamp, RelativeTimestamp } from "@/components/job-timestamp";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SelectionCheckbox } from "@/forms/selection-checkbox";
import { SelectionFormContext, useSelectionForm } from "@/forms/selection-form";
import { getJobRunLabel } from "@/lib/job-detail";
import { useMediaQuery } from "@/lib/use-media-query";

import { getJobActionAvailability, getJobActionLabels, JOB_ACTION_ORDER } from "./job-actions.js";
import type { JobActionKey } from "./job-actions.js";
import { parseJobsRouteSearch } from "./job-list-search.js";
import type { JobListSortByDto, JobsRouteSearch } from "./job-list-search.js";

const features = tableFeatures({
  rowSelectionFeature,
  rowPaginationFeature,
  columnVisibilityFeature,
});

const SORTABLE_DATE_COLUMNS = [
  { accessorKey: "createdAt", label: "Created time" },
  { accessorKey: "updatedAt", label: "Updated time" },
  { accessorKey: "nextRunAt", label: "Next run" },
] as const satisfies readonly {
  readonly accessorKey: Extract<JobListSortByDto, "createdAt" | "updatedAt" | "nextRunAt">;
  readonly label: string;
}[];

interface JobsColumnsOptions {
  readonly busy: boolean;
  readonly activeSortBy: JobListSortByDto;
  readonly capabilities: CapabilitiesDto | undefined;
  readonly direction: JobsRouteSearch["sortDirection"];
  readonly onAction: (action: JobActionKey, job: JobDto) => void;
  readonly onSortChange: (sortBy: JobListSortByDto) => void;
}

const CompactTableContext = createContext(false);
const JobsColumnsContext = createContext<JobsColumnsOptions | null>(null);

const JobNameCell = ({ row }: JobCellProps) => {
  const compact = useContext(CompactTableContext);

  return (
    <div className="min-w-0 whitespace-normal">
      <Link
        to="/jobs/$jobId"
        search={(current) => parseJobsRouteSearch(current)}
        params={{ jobId: row.original.id }}
        className="break-all font-medium underline decoration-border underline-offset-4 hover:text-primary"
      >
        {row.original.name}
      </Link>
      {compact ? (
        <p className="mt-1 flex flex-wrap gap-x-1 text-xs text-muted-foreground">
          <span className="font-mono" title={row.original.id}>
            …{row.original.id.slice(-8)}
          </span>
          <span>Priority {row.original.priority ?? 0}</span>
          <span title="Created">
            · <RelativeTimestamp value={row.original.createdAt} />
          </span>
        </p>
      ) : null}
    </div>
  );
};

const useJobsColumnsOptions = (): JobsColumnsOptions => {
  const options = useContext(JobsColumnsContext);

  if (!options) {
    throw new Error("Jobs table cells require column options.");
  }

  return options;
};

const renderSortIcon = (isActive: boolean, direction: JobsRouteSearch["sortDirection"]) => {
  if (!isActive) {
    return <ArrowUpDown className="size-3.5" />;
  }

  if (direction === "asc") {
    return <ArrowUp className="size-3.5" />;
  }

  return <ArrowDown className="size-3.5" />;
};

const JobColumnSortHeader = ({
  columnId,
  label,
}: {
  readonly columnId: JobListSortByDto;
  readonly label: string;
}) => {
  const { activeSortBy, direction, onSortChange } = useJobsColumnsOptions();
  const isActive = activeSortBy === columnId;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-auto px-0 text-left font-medium text-muted-foreground hover:bg-transparent hover:text-foreground"
      onClick={() => {
        onSortChange(columnId);
      }}
    >
      <span>{label}</span>
      {renderSortIcon(isActive, direction)}
    </Button>
  );
};

const JobDateCell = ({
  job,
  field,
}: {
  readonly job: JobDto;
  readonly field: (typeof SORTABLE_DATE_COLUMNS)[number]["accessorKey"];
}) => (
  <div className="whitespace-nowrap">
    {field === "nextRunAt" ? (
      <span className="text-xs text-muted-foreground">{getJobRunLabel(job)}</span>
    ) : null}
    <JobTimestamp value={job[field]} />
  </div>
);

const JobActionsCell = ({ row }: JobCellProps) => {
  const { busy, capabilities, onAction } = useJobsColumnsOptions();
  const job = row.original;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon" disabled={busy} aria-label={`Actions for ${job.id}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        }
      />
      <DropdownMenuContent className="w-64" align="end">
        {JOB_ACTION_ORDER.map((action) => {
          const { disabled, reason } = getJobActionAvailability(job, capabilities, action);
          const { actionLabel: label } = getJobActionLabels(action, "single");
          const reasonId = `${job.id}-${action}-reason`;

          return (
            <DropdownMenuItem
              key={action}
              className={action === "delete" ? "text-destructive" : undefined}
              disabled={busy || disabled}
              aria-label={label}
              aria-describedby={
                reason === undefined || reason === null || reason === "" ? undefined : reasonId
              }
              onClick={() => {
                onAction(action, job);
              }}
            >
              <div>
                <span>{label}</span>
                {reason === undefined || reason === null || reason === "" ? null : (
                  <p id={reasonId} className="mt-1 whitespace-normal text-xs text-muted-foreground">
                    {reason}
                  </p>
                )}
              </div>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const createJobsColumns = (): ColumnDef<typeof features, JobDto>[] => [
  {
    id: "select",
    header: ({ table }) => (
      <SelectionCheckbox
        label="Select all jobs on this page"
        name="all"
        indeterminate={table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()}
        onChange={(checked) => {
          table.toggleAllPageRowsSelected(checked);
        }}
      />
    ),
    cell: ({ row }) => (
      <SelectionCheckbox
        label={`Select job row ${row.original.name} ${row.original.id}`}
        name={`selected.${row.id}`}
        onChange={() => {
          row.toggleSelected();
        }}
      />
    ),
  },
  { accessorKey: "name", header: "Job name", cell: JobNameCell },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => <JobStatusBadge status={row.original.status} />,
  },
  {
    accessorKey: "priority",
    header: "Priority",
    cell: ({ row }) => <span className="font-mono tabular-nums">{row.original.priority ?? 0}</span>,
  },
  ...SORTABLE_DATE_COLUMNS.map((column): ColumnDef<typeof features, JobDto> => ({
    accessorKey: column.accessorKey,
    header: () => <JobColumnSortHeader columnId={column.accessorKey} label={column.label} />,
    cell: ({ row }) => <JobDateCell job={row.original} field={column.accessorKey} />,
  })),
  {
    id: "identifier",
    header: () => <JobColumnSortHeader columnId="identifier" label="Identifier" />,
    cell: ({ row }) => <span className="whitespace-nowrap text-xs">{row.original.id}</span>,
  },
  { id: "actions", header: "Actions", cell: JobActionsCell },
];

const JOB_COLUMNS = createJobsColumns();

const getSortAriaValue = (
  isActive: boolean,
  direction: JobsRouteSearch["sortDirection"],
): "ascending" | "descending" | "none" => {
  if (!isActive) {
    return "none";
  }

  return direction === "asc" ? "ascending" : "descending";
};

const getColumnVisibilityClass = (id: string): string => {
  if (id === "name") {
    return "md:w-48";
  }

  if (id === "select") {
    return "w-10";
  }

  if (id === "status") {
    return "w-28";
  }

  if (id === "priority") {
    return "w-24";
  }

  if (id === "actions") {
    return "w-18";
  }

  if (id === "createdAt" || id === "updatedAt") {
    return "w-48";
  }

  if (id === "identifier") {
    return "w-52";
  }

  if (id === "nextRunAt") {
    return "w-48";
  }

  return "";
};

// Gate the import itself so production builds never load the devtools or emit their assets.
const JobsTableDevtools =
  import.meta.env.DEV && import.meta.env.MODE !== "test"
    ? lazy(async () => {
        const module = await import("./jobs-table-devtools.js");

        return { default: module.JobsTableDevtools };
      })
    : null;

const JobsTable = ({
  jobs,
  rowSelection,
  onRowSelectionChange,
  options,
}: {
  readonly jobs: JobDto[];
  readonly rowSelection: RowSelectionState;
  readonly onRowSelectionChange: (updater: Updater<RowSelectionState>) => void;
  readonly options: JobsColumnsOptions;
}) => {
  const selected = Object.fromEntries(jobs.map((job) => [job.id, Boolean(rowSelection[job.id])]));

  const selectionForm = useSelectionForm(
    selected,
    jobs.length > 0 && jobs.every((job) => rowSelection[job.id]),
  );

  const compact = useMediaQuery("(max-width: 767px)");
  const narrow = useMediaQuery("(max-width: 639px)");

  const table = useTable({
    features,
    onRowSelectionChange,
    key: "jobs",
    data: jobs,
    columns: JOB_COLUMNS,
    getRowId: (row) => row.id,
    enableRowSelection: true,
    manualPagination: true,
    state: {
      rowSelection,
      columnVisibility: {
        createdAt: !compact,
        updatedAt: !compact,
        identifier: !compact,
        priority: !compact,
        nextRunAt: !narrow,
      },
    },
  });

  return (
    <div className="overflow-x-auto">
      <SelectionFormContext value={selectionForm}>
        <CompactTableContext value={compact}>
          <JobsColumnsContext value={options}>
            <Table className="table-fixed md:min-w-296">
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead
                        key={header.id}
                        aria-sort={getSortAriaValue(
                          options.activeSortBy === header.column.id,
                          options.direction,
                        )}
                        className={getColumnVisibilityClass(header.column.id)}
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className={getColumnVisibilityClass(cell.column.id)}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </JobsColumnsContext>
        </CompactTableContext>
      </SelectionFormContext>
      {JobsTableDevtools ? (
        <Suspense fallback={null}>
          <JobsTableDevtools table={table} />
        </Suspense>
      ) : null}
    </div>
  );
};

type JobCellProps = CellContext<typeof features, JobDto>;

type JobsTableInstance = TableInstance<typeof features, JobDto>;

export { type JobsColumnsOptions, JobsTable, type JobsTableInstance };
