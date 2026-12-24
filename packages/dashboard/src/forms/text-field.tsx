import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { isString } from "@/lib/type-guards";

import { useFieldContext } from "./context.js";

interface TextFieldProps {
  id: string;
  label: string;
  description?: string;
  placeholder?: string;
  type?: "number" | "text";
}

export const TextField = ({
  id,
  label,
  description,
  placeholder,
  type = "text",
}: TextFieldProps) => {
  const field = useFieldContext<string>();
  const error = field.state.meta.errors.filter(isString).join(", ");
  const invalid = error !== "";
  const descriptionId = description === undefined ? undefined : `${id}-description`;
  const errorId = invalid ? `${id}-error` : undefined;

  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        aria-invalid={invalid}
        aria-describedby={[descriptionId, errorId].filter(Boolean).join(" ") || undefined}
        name={field.name}
        type={type}
        value={field.state.value}
        placeholder={placeholder}
        onBlur={field.handleBlur}
        onChange={(event) => {
          field.handleChange(event.currentTarget.value);
        }}
      />
      {description === undefined ? null : (
        <FieldDescription id={descriptionId}>{description}</FieldDescription>
      )}
      {invalid ? <FieldError id={errorId}>{error}</FieldError> : null}
    </Field>
  );
};
