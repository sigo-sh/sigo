import { Row, type ComponentCard } from "../card";
import { Input } from "./input";
import { Label } from "./label";

export const card: ComponentCard = {
  name: "Label",
  group: "Inputs",
  height: 140,
  render: () => (
    <div>
      <Row label="default">
        <Label>Order type</Label>
        <Label htmlFor="card-label-input">Linked to input</Label>
      </Row>
      <Row label="with input">
        <div className="flex w-56 flex-col gap-1">
          <Label htmlFor="card-label-size">Size</Label>
          <Input id="card-label-size" placeholder="0.00" />
        </div>
      </Row>
    </div>
  ),
};
