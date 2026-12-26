import { cn } from "cn";
import type { ComponentProps } from "react";

import { Badge } from "@/components/ui/badge";

const TONE_CLASS_NAMES = {
  success: "bg-success/10 text-success",
  info: "bg-info/10 text-info",
  warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "bg-destructive/10 text-destructive",
};

export type StatusTone = keyof typeof TONE_CLASS_NAMES | "neutral";

export const StatusBadge = ({
  tone,
  className,
  ...props
}: Omit<ComponentProps<typeof Badge>, "variant"> & { readonly tone: StatusTone }) =>
  tone === "neutral" ? (
    <Badge variant="outline" className={className} {...props} />
  ) : (
    <Badge variant="secondary" className={cn(TONE_CLASS_NAMES[tone], className)} {...props} />
  );
