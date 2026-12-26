import { CircleCheckIcon, OctagonXIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { Toaster as Sonner } from "sonner";
import type { ToasterProps } from "sonner";

const toasterStyle: CSSProperties & Record<`--${string}`, string> = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--radius)",
};

/** Takes the theme as a prop, because the shadcn version reads it from `next-themes`. */
export const Toaster = ({ theme }: Required<Pick<ToasterProps, "theme">>) => (
  <Sonner
    theme={theme}
    className="z-40!"
    closeButton
    duration={5000}
    icons={{
      success: <CircleCheckIcon className="size-4" />,
      error: <OctagonXIcon className="size-4" />,
    }}
    style={toasterStyle}
  />
);
