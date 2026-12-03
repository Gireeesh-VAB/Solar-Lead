import { IonInput, IonInputPasswordToggle } from "@ionic/react";
import type { TextFieldTypes } from "@ionic/core";
import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";

interface TextFieldProps<T extends FieldValues> {
  control: Control<T>;
  name: Path<T>;
  label: string;
  type?: TextFieldTypes;
  autocomplete?: string;
  inputMode?: "text" | "numeric" | "email" | "tel" | "url";
  /** Runs on every keystroke, e.g. to strip letters from a phone number. */
  transform?: (value: string) => string;
  passwordToggle?: boolean;
  disabled?: boolean;
}

/** An Ionic text box wired to react-hook-form, with the error under it. */
export function TextField<T extends FieldValues>({
  control,
  name,
  label,
  type = "text",
  autocomplete,
  inputMode,
  transform,
  passwordToggle,
  disabled,
}: TextFieldProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <IonInput
          label={label}
          labelPlacement="floating"
          fill="outline"
          type={type}
          autocomplete={autocomplete as never}
          inputmode={inputMode}
          disabled={disabled}
          value={field.value as string}
          errorText={fieldState.error?.message}
          className={fieldState.error ? "ion-invalid ion-touched" : ""}
          onIonInput={(event) => {
            const raw = String(event.detail.value ?? "");
            field.onChange(transform ? transform(raw) : raw);
          }}
          onIonBlur={field.onBlur}
        >
          {passwordToggle && <IonInputPasswordToggle slot="end" />}
        </IonInput>
      )}
    />
  );
}
