import { Row, type ComponentCard } from "../card";
import { Button } from "./button";

const variants = [
  "primary",
  "secondary",
  "outline",
  "ghost",
  "link",
  "destructive",
  "buy",
  "sell",
  "outcomeYes",
  "outcomeNo",
] as const;
const sizes = ["small", "regular", "large"] as const;

export const card: ComponentCard = {
  name: "Button",
  group: "Actions",
  height: 200,
  render: () => (
    <div>
      <Row label="variant">
        {variants.map((v) => (
          <Button key={v} variant={v}>
            {v}
          </Button>
        ))}
      </Row>
      <Row label="size">
        {sizes.map((s) => (
          <Button key={s} size={s}>
            {s}
          </Button>
        ))}
      </Row>
      <Row label="state">
        <Button variant="secondary" radius="full">
          Pill
        </Button>
        <Button loading>Submitting</Button>
        <Button disabled>Disabled</Button>
      </Row>
    </div>
  ),
};
