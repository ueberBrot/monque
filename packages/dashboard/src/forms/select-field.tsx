import { useId } from "react";

import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useFieldContext } from "./context.js";

interface SelectFieldProps {
  label: string;
  id?: string;
  bare?: boolean;
  className?: string;
  options: readonly {
    label: string;
    value: string;
  }[];
}

export const SelectField = ({ label, options, id, bare = false, className }: SelectFieldProps) => {
  const field = useFieldContext<string>();
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  const control = (
    <Select
      name={field.name}
      items={options}
      value={field.state.value}
      onValueChange={(value) => {
        field.handleChange(value ?? "");
      }}
    >
      <SelectTrigger
        id={fieldId}
        aria-label={label}
        className={className}
        onBlur={field.handleBlur}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (bare) {
    return control;
  }

  return (
    <Field>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      {control}
    </Field>
  );
};
