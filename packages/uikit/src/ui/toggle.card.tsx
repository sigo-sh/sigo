import { Bold, Italic } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Toggle } from "./toggle";

const variants = ["default", "outline", "text"] as const;
const sizes = ["sm", "default", "lg"] as const;

export const card: ComponentCard = {
  name: "Toggle",
  group: "Actions",
  height: 200,
  render: () => (
    <div>
      {variants.map((variant) => (
        <Row key={variant} label={variant}>
          {sizes.map((size) => (
            <Toggle key={size} variant={variant} size={size} label={size} />
          ))}
          <Toggle variant={variant} defaultChecked label="On" />
          <Toggle variant={variant} disabled label="Disabled" />
          <Toggle variant={variant} aria-label="Bold" iconInstance={<Bold />} />
          <Toggle variant={variant} defaultChecked aria-label="Italic" iconInstance={<Italic />} />
        </Row>
      ))}
    </div>
  ),
};
