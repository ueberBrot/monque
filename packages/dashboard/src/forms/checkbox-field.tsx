import { Checkbox } from "@/components/ui/checkbox";

import { useFieldContext } from "./context.js";

interface CheckboxFieldProps {
  label: string;
  indeterminate?: boolean;
}

export const CheckboxField = ({ label, indeterminate = false }: CheckboxFieldProps) => {
  const field = useFieldContext<boolean>();

  return (
    <Checkbox
      name={field.name}
      aria-label={label}
      checked={field.state.value}
      indeterminate={indeterminate}
      onBlur={field.handleBlur}
      onCheckedChange={field.handleChange}
    />
  );
};
