import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const TONE_CLASS_NAMES = {
  default: "border-border bg-card text-foreground",
  danger: "border-destructive/30 bg-destructive/10 text-destructive",
  warning: "border-warning/30 bg-warning/10 text-warning-foreground",
};

const DashboardState = ({
  title,
  description,
  tone = "default",
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly tone?: keyof typeof TONE_CLASS_NAMES;
  readonly children?: ReactNode;
}) => (
  <section className={cn("grid min-w-0 gap-4 rounded-xl border p-6", TONE_CLASS_NAMES[tone])}>
    <div className="grid min-w-0 gap-2" role={tone === "default" ? undefined : "alert"}>
      <h1 className="text-lg font-semibold wrap-break-word">{title}</h1>
      <p
        className={cn(
          "max-w-prose text-sm wrap-break-word",
          tone === "default" && "text-muted-foreground",
        )}
      >
        {description}
      </p>
    </div>
    {children === undefined ? null : <div className="flex flex-wrap gap-2">{children}</div>}
  </section>
);

const RetryButton = ({
  onRetry,
  fetching,
}: {
  readonly onRetry: () => void;
  readonly fetching: boolean;
}) => (
  <Button
    type="button"
    variant="outline"
    onClick={onRetry}
    disabled={fetching}
    aria-busy={fetching}
  >
    <RefreshCw className="size-4" aria-hidden="true" />
    {fetching ? "Retrying…" : "Retry"}
  </Button>
);

export { DashboardState, RetryButton };
