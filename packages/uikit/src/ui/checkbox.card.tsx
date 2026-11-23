import { Row, type ComponentCard } from "../card";
import { Checkbox } from "./checkbox";
import { Label } from "./label";

export const card: ComponentCard = {
  name: "Checkbox",
  group: "Inputs",
  height: 230,
  render: () => (
    <div>
      {(["sm", "md"] as const).map((size) => (
        <Row key={size} label={size}>
          <Checkbox size={size} aria-label="Unchecked" />
          <Checkbox size={size} defaultChecked aria-label="Checked" />
          <Checkbox size={size} checked="indeterminate" aria-label="Indeterminate" />
          <Checkbox size={size} disabled aria-label="Disabled" />
          <Checkbox size={size} disabled defaultChecked aria-label="Disabled checked" />
        </Row>
      ))}
      <Row label="label">
        <div className="flex items-center gap-2">
          <Checkbox id="card-checkbox-terms" defaultChecked />
          <Label htmlFor="card-checkbox-terms">Reduce only</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id="card-checkbox-tpsl" />
          <Label htmlFor="card-checkbox-tpsl">Take profit / Stop loss</Label>
        </div>
      </Row>
    </div>
  ),
};
