// 编辑页右栏的表单小件（SIG-210）：数值框（文本原样进草稿，解析与范围由 context 校验，问题挂回来标红）、下拉、分段切换。
import { useId } from "react";

import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@sigla/uikit/ui/input-group";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

export function NumberInputField({
  label,
  value,
  onChange,
  unit,
  hint,
  error,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly unit?: string;
  readonly hint?: string | null;
  readonly error?: string | null;
  readonly testId?: string;
}) {
  const id = useId();
  const invalid = error !== undefined && error !== null;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          aria-invalid={invalid}
          onChange={(event) => onChange(event.target.value)}
          data-testid={testId}
        />
        {unit === undefined ? null : (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{unit}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
      {hint === undefined || hint === null ? null : <FieldDescription>{hint}</FieldDescription>}
      {invalid ? <FieldError>{error}</FieldError> : null}
    </Field>
  );
}

export interface Option<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

export function SelectField<Value extends string>({
  label,
  value,
  options,
  onChange,
  error,
  testId,
}: {
  readonly label: string;
  readonly value: Value | "";
  readonly options: readonly Option<Value>[];
  readonly onChange: (value: Value) => void;
  readonly error?: string | null;
  readonly testId?: string;
}) {
  const invalid = error !== undefined && error !== null;
  return (
    <Field data-invalid={invalid}>
      <FieldLabel>{label}</FieldLabel>
      <Select value={value} onValueChange={(next) => onChange(next as Value)}>
        <SelectTrigger
          variant="filled"
          size="default"
          aria-label={label}
          aria-invalid={invalid}
          data-testid={testId}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {invalid ? <FieldError>{error}</FieldError> : null}
    </Field>
  );
}

export function SegmentField<Value extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly Option<Value>[];
  readonly onChange: (value: Value) => void;
  readonly testId?: string;
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <SegmentedToggleGroup
        type="single"
        value={value}
        aria-label={label}
        className="w-fit"
        onValueChange={(next) => {
          const picked = options.find((option) => option.value === next);
          if (picked !== undefined) onChange(picked.value);
        }}
        data-testid={testId}
      >
        {options.map((option) => (
          <SegmentedToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </SegmentedToggleGroupItem>
        ))}
      </SegmentedToggleGroup>
    </Field>
  );
}
