import { Row, type ComponentCard } from "../card";
import { Switch } from "./switch";

export const card: ComponentCard = {
  name: "Switch",
  group: "Inputs",
  height: 220,
  render: () => (
    <div>
      {(["sm", "md"] as const).map((size) => (
        <Row key={size} label={size}>
          <Switch size={size} aria-label="Off" />
          <Switch size={size} defaultChecked aria-label="On" />
          <Switch size={size} disabled aria-label="Disabled" />
          <Switch size={size} disabled defaultChecked aria-label="Disabled on" />
        </Row>
      ))}
      <Row label="label">
        <Switch label="Hide small balances" defaultChecked />
        <Switch size="md" label="One-click trading" description="Skip the confirmation dialog" />
      </Row>
      <Row label="segmented">
        <Switch variant="segmented" options={["$", "%"]} aria-label="Unit" />
        <Switch variant="segmented" options={["$", "%"]} defaultChecked aria-label="Unit checked" />
        <Switch variant="segmented" options={["$", "%"]} disabled aria-label="Unit disabled" />
      </Row>
    </div>
  ),
};
