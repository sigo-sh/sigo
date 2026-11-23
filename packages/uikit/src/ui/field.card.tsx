import { Row, type ComponentCard } from "../card";
import { Checkbox } from "./checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "./field";
import { Input } from "./input";
import { Switch } from "./switch";

export const card: ComponentCard = {
  name: "Field",
  group: "Inputs",
  height: 470,
  render: () => (
    <div className="flex flex-wrap items-start gap-10">
      <FieldSet className="w-80">
        <FieldLegend>Withdraw</FieldLegend>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="card-field-address">Address</FieldLabel>
            <Input id="card-field-address" placeholder="0x…" />
            <FieldDescription>Arbitrum One address that receives the funds.</FieldDescription>
          </Field>
          <Field data-invalid="true">
            <FieldLabel htmlFor="card-field-amount">Amount</FieldLabel>
            <Input id="card-field-amount" defaultValue="9999" destructive />
            <FieldError>Exceeds withdrawable balance.</FieldError>
          </Field>
          <FieldSeparator>or</FieldSeparator>
          <Field orientation="horizontal">
            <Checkbox id="card-field-confirm" />
            <FieldContent>
              <FieldLabel htmlFor="card-field-confirm">I have checked the address</FieldLabel>
              <FieldDescription>Transfers cannot be reversed.</FieldDescription>
            </FieldContent>
          </Field>
        </FieldGroup>
      </FieldSet>
      <div className="w-80">
        <Row label="horizontal">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>One-click trading</FieldTitle>
              <FieldDescription>Skip order confirmation.</FieldDescription>
            </FieldContent>
            <Switch aria-label="One-click trading" />
          </Field>
        </Row>
      </div>
    </div>
  ),
};
