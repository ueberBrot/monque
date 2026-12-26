import type { CapabilitiesDto, SchedulerHealthDto } from "@monque/management/contract";
import { useQueries } from "@tanstack/react-query";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { listDashboardCapabilityStates } from "@/capabilities";
import { DashboardState, RetryButton } from "@/components/dashboard-state";
import { ProcessingControls } from "@/components/processing-controls";
import { QueryFreshness, RefreshButton } from "@/components/query-freshness";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocumentVisiblePollingInterval } from "@/lib/document-visibility";
import { cn } from "@/lib/utils";
import { resolveDashboardReadState } from "@/management-errors";

const routeApi = getRouteApi("/health");
const SUMMARY_SKELETON_CARD_COUNT = 3;
const HEALTH_PANEL_CLASS_NAME = "rounded-lg border border-border bg-card p-5";

const HealthPanel = ({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) => <section className={cn(HEALTH_PANEL_CLASS_NAME, className)}>{children}</section>;

const HealthRoutePendingState = () => (
  <output aria-label="Loading Health…" className="grid min-w-0 gap-6">
    <div className="grid min-w-0 gap-2">
      <Skeleton className="h-8 w-24" />
      <Skeleton className="h-4 w-full max-w-96" />
    </div>
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        {Array.from({ length: SUMMARY_SKELETON_CARD_COUNT }, (_, index) => (
          <HealthPanel key={String(index)}>
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mt-4 h-6 w-40" />
            <Skeleton className="mt-3 h-10 w-full" />
          </HealthPanel>
        ))}
      </div>
      <div className="rounded-lg border border-border bg-card px-5 py-3">
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
    <HealthPanel>
      <Skeleton className="h-7 w-40" />
      <Skeleton className="mt-2 h-5 w-72 max-w-full" />
      <div className="mt-5 grid gap-x-6 sm:grid-cols-2">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => (
          <div key={row} className="border-t border-border py-3">
            <Skeleton className="h-5 w-full" />
          </div>
        ))}
      </div>
    </HealthPanel>
  </output>
);

const getSchedulerSummary = ({ scheduler }: SchedulerHealthDto): HealthSummaryCardProps =>
  scheduler.running
    ? {
        title: "Scheduler",
        heading: "Scheduler running",
        description: "The scheduler is started.",
        badgeLabel: "Running",
        badgeVariant: "success",
        icon: <CheckCircle2 className="size-4" />,
      }
    : {
        title: "Scheduler",
        heading: "Scheduler not running",
        description: "The scheduler is not started, or it is stopped.",
        badgeLabel: "Not running",
        badgeVariant: "danger",
        icon: <AlertTriangle className="size-4" />,
      };

const getManagementApiSummary = (refreshFailed: boolean): HealthSummaryCardProps =>
  refreshFailed
    ? {
        title: "Management API",
        heading: "Last refresh failed",
        description: "This page shows the data of an earlier refresh.",
        badgeLabel: "Refresh failed",
        badgeVariant: "warning",
        icon: <AlertTriangle className="size-4" />,
      }
    : {
        title: "Management API",
        heading: "Management API reachable",
        description: "Connected. Health and permissions are available.",
        badgeLabel: "Reachable",
        badgeVariant: "success",
        icon: <RefreshCw className="size-4" />,
      };

const getManagementModeSummary = (capabilities: CapabilitiesDto): HealthSummaryCardProps => {
  if (capabilities.readOnly) {
    return {
      title: "Mode",
      heading: "Read-only access",
      description: "You can inspect jobs. Changes are disabled.",
      badgeLabel: "Read only",
      badgeVariant: "warning",
      icon: <Lock className="size-4" />,
    };
  }

  return {
    title: "Mode",
    heading: "Job actions enabled",
    description: "Your permissions determine which job actions are available.",
    badgeLabel: "Writable",
    badgeVariant: "outline",
    icon: <Lock className="size-4" />,
  };
};

const HEALTH_SECTION_LABEL_CLASS_NAME = "text-sm font-medium text-muted-foreground";

const HealthSummaryCard = ({
  title,
  heading,
  description,
  badgeLabel,
  badgeVariant,
  icon,
}: HealthSummaryCardProps) => (
  <HealthPanel>
    <div className="flex items-center justify-between gap-3">
      <p className={HEALTH_SECTION_LABEL_CLASS_NAME}>{title}</p>
      <Badge variant={badgeVariant}>{badgeLabel}</Badge>
    </div>
    <div className="mt-4 flex items-start gap-3">
      <div
        className={cn(
          "rounded-full bg-muted p-2 text-muted-foreground",
          badgeVariant === "danger" && "bg-destructive/10 text-destructive",
          badgeVariant === "success" && "bg-success/10 text-success",
        )}
      >
        {icon}
      </div>
      <div>
        <h2 className="text-base font-semibold">{heading}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  </HealthPanel>
);

const formatPollingInterval = (pollingIntervalMs: number | undefined): string => {
  if (pollingIntervalMs === undefined) {
    return "Off";
  }

  const seconds = Math.round(pollingIntervalMs / 1000);

  return `${seconds} second${seconds === 1 ? "" : "s"}`;
};

const HealthDefinition = ({
  term,
  children,
}: {
  readonly term: string;
  readonly children: ReactNode;
}) => (
  <div className="grid min-w-0 gap-1">
    <dt className={HEALTH_SECTION_LABEL_CLASS_NAME}>{term}</dt>
    <dd className="text-sm">{children}</dd>
  </div>
);

const HealthRouteContent = ({
  freshness,
  fetching,
  refreshFailed,
  onRefresh,
  health,
  capabilities,
  pollingIntervalMs,
}: {
  readonly onRefresh: () => void;
  readonly freshness: ReactNode;
  readonly fetching: boolean;
  readonly refreshFailed: boolean;
  readonly health: SchedulerHealthDto;
  readonly capabilities: CapabilitiesDto;
  readonly pollingIntervalMs: number | undefined;
}) => {
  const capabilityStates = listDashboardCapabilityStates(capabilities);
  const availableActionCount = capabilityStates.filter((capability) => capability.available).length;
  const schedulerSummary = getSchedulerSummary(health);
  const managementModeSummary = getManagementModeSummary(capabilities);

  return (
    <section className="grid gap-6">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Health</h1>
          <div className="flex flex-wrap items-center gap-3">
            {freshness}
            <RefreshButton onRefresh={onRefresh} fetching={fetching} />
          </div>
        </div>
        <p className="max-w-prose text-sm text-muted-foreground">
          Scheduler status and the actions available to you.
        </p>
      </div>
      <div className="grid gap-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <HealthSummaryCard {...schedulerSummary} />
          <HealthSummaryCard {...getManagementApiSummary(refreshFailed)} />
          <HealthSummaryCard {...managementModeSummary} />
        </div>
        <Collapsible className="rounded-lg border border-border bg-card px-5 py-3">
          <CollapsibleTrigger
            render={<Button variant="ghost" className="w-full justify-between" />}
          >
            Connection details{" "}
            <span className="text-xs text-muted-foreground">
              Base refresh: {formatPollingInterval(pollingIntervalMs)}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <dl className="grid gap-3 py-3 text-sm sm:grid-cols-2">
              <HealthDefinition term="Job refresh interval">
                {formatPollingInterval(pollingIntervalMs)}
              </HealthDefinition>
              <HealthDefinition term="Access">
                Your host application manages sign-in and permissions.
              </HealthDefinition>
            </dl>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <HealthPanel>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mt-2 text-lg font-semibold">Action availability</h2>
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              Permissions are set by your host application.
            </p>
          </div>
          <Badge variant={availableActionCount === capabilityStates.length ? "success" : "warning"}>
            {availableActionCount} of {capabilityStates.length} available
          </Badge>
        </div>
        <ul className="mt-5 grid gap-x-6 sm:grid-cols-2">
          {capabilityStates.map((capability) => (
            <li key={capability.action} className="border-t border-border py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium">{capability.label}</h3>
                  {capability.available ? null : (
                    <p className="mt-2 text-sm text-muted-foreground">{capability.reason}</p>
                  )}
                </div>
                <Badge variant={capability.available ? "success" : "outline"}>
                  {capability.available ? "Available" : "Unavailable"}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      </HealthPanel>
    </section>
  );
};

const HealthRoute = () => {
  const { managementApi, runtimeConfig } = routeApi.useRouteContext();
  const refetchInterval = useDocumentVisiblePollingInterval(runtimeConfig.pollingIntervalMs, 3);

  const capabilitiesInterval = useDocumentVisiblePollingInterval(
    runtimeConfig.pollingIntervalMs,
    6,
  );

  const [healthQuery, capabilitiesQuery] = useQueries({
    queries: [
      { ...managementApi.orpc.health.queryOptions(), refetchInterval },
      { ...managementApi.orpc.capabilities.queryOptions(), refetchInterval: capabilitiesInterval },
    ],
  });

  const fetching = healthQuery.isFetching || capabilitiesQuery.isFetching;

  const refresh = (): void => {
    void healthQuery.refetch();
    void capabilitiesQuery.refetch();
  };

  const { error, showContent } = resolveDashboardReadState({
    errors: [healthQuery.error, capabilitiesQuery.error],
    hasData: healthQuery.data !== undefined && capabilitiesQuery.data !== undefined,
    resource: "health",
    refreshFailureTitle: "Health could not be refreshed",
  });

  const errorPanel = error ? (
    <DashboardState {...error}>
      <RetryButton fetching={fetching} onRetry={refresh} />
    </DashboardState>
  ) : null;

  if (errorPanel && !showContent) {
    return errorPanel;
  }

  if (!healthQuery.data || !capabilitiesQuery.data) {
    return <HealthRoutePendingState />;
  }

  return (
    <div className="grid gap-6">
      {errorPanel}
      <HealthRouteContent
        freshness={
          <QueryFreshness
            updatedAt={Math.min(healthQuery.dataUpdatedAt, capabilitiesQuery.dataUpdatedAt)}
            fetching={fetching}
            paused={
              healthQuery.fetchStatus === "paused" || capabilitiesQuery.fetchStatus === "paused"
            }
            pollingIntervalMs={runtimeConfig.pollingIntervalMs}
          />
        }
        fetching={fetching}
        refreshFailed={error !== undefined}
        onRefresh={refresh}
        health={healthQuery.data}
        capabilities={capabilitiesQuery.data}
        pollingIntervalMs={runtimeConfig.pollingIntervalMs}
      />
      <ProcessingControls
        managementApi={managementApi}
        pollingIntervalMs={runtimeConfig.pollingIntervalMs}
      />
    </div>
  );
};

export const Route = createFileRoute("/health")({
  component: HealthRoute,
  pendingComponent: HealthRoutePendingState,
});

interface HealthSummaryCardProps {
  readonly title: string;
  readonly heading: string;
  readonly description: string;
  readonly badgeLabel: string;
  readonly badgeVariant: ComponentProps<typeof Badge>["variant"];
  readonly icon: ReactNode;
}
