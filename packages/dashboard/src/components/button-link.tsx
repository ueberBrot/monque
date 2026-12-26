import { createLink } from "@tanstack/react-router";
import { cn } from "cn";
import type { ComponentProps } from "react";

import { buttonVariants } from "@/components/ui/button";

const ButtonAnchor = ({
  children,
  className,
  disabled: _disabled,
  ...props
}: ComponentProps<"a"> & {
  disabled?: boolean;
}) => (
  <a
    {...props}
    className={cn(
      buttonVariants({ variant: "outline" }),
      "aria-disabled:pointer-events-none aria-disabled:opacity-50",
      className,
    )}
  >
    {children}
  </a>
);

export const ButtonLink = createLink(ButtonAnchor);
