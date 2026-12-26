import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { getOperatorTimeZoneLabel, parseDateTime } from "@/lib/dates";

const DateTimeEditor = lazy(async () => {
  const module = await import("./date-time-editor.js");

  return { default: module.DateTimeEditor };
});

/** Moves over the trigger if the calendar does not fit. `PopoverContent` can only flip its side. */
const PickerPopup = ({ children }: { readonly children: ReactNode }) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Positioner
      align="start"
      sideOffset={4}
      collisionAvoidance={{ side: "shift", align: "shift" }}
      className="isolate z-50"
    >
      <PopoverPrimitive.Popup
        data-slot="popover-content"
        className="flex max-h-(--available-height) w-80 max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col gap-3 overflow-y-auto overscroll-contain rounded-lg bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
      >
        {children}
      </PopoverPrimitive.Popup>
    </PopoverPrimitive.Positioner>
  </PopoverPrimitive.Portal>
);

const DateTimePicker = ({
  id,
  label,
  value,
  onChange,
  allowClear,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly allowClear: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const current = parseDateTime(value.slice(0, 10), value.slice(11, 16));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            aria-label={label}
            aria-describedby={`${id}-value`}
            variant="outline"
            className="w-full justify-start text-left font-normal"
          >
            <CalendarIcon className="size-4 text-muted-foreground" />
            <span id={`${id}-value`}>
              {current ? format(current, "MMM d, yyyy · HH:mm") : "Choose date and time"}
            </span>
          </Button>
        }
      />
      <PickerPopup>
        <div className="grid gap-1">
          <PopoverTitle>{label}</PopoverTitle>
          <PopoverDescription>Local time · {getOperatorTimeZoneLabel()}</PopoverDescription>
        </div>
        {open ? (
          <Suspense fallback={<output className="h-72">Loading calendar…</output>}>
            <DateTimeEditor
              id={id}
              value={value}
              allowClear={allowClear}
              onApply={(nextValue) => {
                onChange(nextValue);
                setOpen(false);
              }}
            />
          </Suspense>
        ) : null}
      </PickerPopup>
    </Popover>
  );
};

export { DateTimePicker };
