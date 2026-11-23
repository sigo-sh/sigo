import { Row, type ComponentCard } from "../card";
import { Textarea } from "./textarea";

export const card: ComponentCard = {
  name: "Textarea",
  group: "Inputs",
  height: 150,
  render: () => (
    <div>
      <Row label="state">
        <Textarea className="w-72" placeholder="Placeholder" rows={3} />
        <Textarea className="w-72" defaultValue="Filled value spanning a line." rows={3} />
        <Textarea className="w-72" aria-invalid defaultValue="Invalid" rows={3} />
        <Textarea className="w-72" disabled defaultValue="Disabled" rows={3} />
      </Row>
    </div>
  ),
};
