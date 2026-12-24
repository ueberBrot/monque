import { DateTimePicker } from "@/components/date-time-picker";
import { Field, FieldLabel } from "@/components/ui/field";

import { useFieldContext } from "./context.js";

export const DateTimeField = ({
  id,
  label,
  allowClear = true,
}: {
  id: string;
  label: string;
  allowClear?: boolean;
}) => {
  const field = useFieldContext<string>();

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <DateTimePicker
        id={id}
        label={label}
        value={field.state.value}
        onChange={field.handleChange}
        allowClear={allowClear}
      />
    </Field>
  );
};
