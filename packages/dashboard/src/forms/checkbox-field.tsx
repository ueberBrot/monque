import { Checkbox } from "@/components/ui/checkbox";

import { useFieldContext } from "./context.js";

export const CheckboxField = ({ label }: { label: string }) => {
  const field = useFieldContext<boolean>();

  return (
    <Checkbox
      name={field.name}
      aria-label={label}
      checked={field.state.value}
      onBlur={field.handleBlur}
      onCheckedChange={field.handleChange}
    />
  );
};
