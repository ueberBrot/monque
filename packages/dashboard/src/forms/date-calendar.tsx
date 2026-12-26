import { useEffect, useRef } from "react";
import type { ComponentProps } from "react";
import { useDayPicker } from "react-day-picker";
import type { DayButtonProps, RootProps } from "react-day-picker";

import { Calendar, CalendarDayButton } from "@/components/ui/calendar";

const CalendarRoot = ({ rootRef, ...props }: RootProps) => (
  <div data-slot="calendar" ref={rootRef} {...props} />
);

/** The shadcn button does not attach the ref that moves the focus with the arrow keys. */
const FocusableDayButton = (props: DayButtonProps) => {
  const { focused } = props.modifiers;
  const { locale } = useDayPicker().dayPickerProps;
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (focused === true) {
      ref.current?.focus();
    }
  }, [focused]);

  // `CalendarDayButton` passes its props to the button, but its type has no `ref`.
  const buttonProps = { ...props, ref };

  return <CalendarDayButton {...buttonProps} {...(locale && { locale })} />;
};

// The shadcn calendar creates its parts on each render, which replaces the DOM and loses the focus.
const components = { Root: CalendarRoot, DayButton: FocusableDayButton };

export const DateCalendar = (props: ComponentProps<typeof Calendar>) => (
  <Calendar {...props} components={components} />
);
