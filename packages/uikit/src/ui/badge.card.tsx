import { ArrowUpRightIcon } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Badge } from "./badge";

const variants = ["default", "secondary", "outline"] as const;
const colors = ["default", "brand", "orange", "green", "blue", "red"] as const;
const sizes = ["sm", "md", "lg"] as const;
const pill = { rounded: "full" } as const;

export const card: ComponentCard = {
  name: "Badge",
  group: "Display",
  height: 340,
  render: () => (
    <div>
      {variants.map((variant) => (
        <Row key={variant} label={variant}>
          {colors.map((color) => (
            <Badge key={color} variant={variant} color={color}>
              {color}
            </Badge>
          ))}
        </Row>
      ))}
      <Row label="size">
        {sizes.map((size) => (
          <Badge key={size} size={size} color="brand">
            {size}
          </Badge>
        ))}
      </Row>
      <Row label="pill">
        {sizes.map((size) => (
          <Badge key={size} size={size} {...pill} variant="secondary" color="green">
            {size}
          </Badge>
        ))}
      </Row>
      <Row label="icon">
        <Badge color="blue" rightIcon={<ArrowUpRightIcon />}>
          Open
        </Badge>
        <Badge variant="outline" color="orange" leftIcon={<ArrowUpRightIcon />}>
          Pending
        </Badge>
      </Row>
    </div>
  ),
};
