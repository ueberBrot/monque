import { createFormHook } from "@tanstack/react-form";

import { CheckboxField } from "./checkbox-field.js";
import { fieldContext, formContext } from "./context.js";
import { DateTimeField } from "./date-time-field.js";
import { SelectField } from "./select-field.js";
import { TextField } from "./text-field.js";

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    CheckboxField,
    DateTimeField,
    SelectField,
    TextField,
  },
  formComponents: {},
});
