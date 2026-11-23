import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";

const variants = ["default", "outline", "text"] as const;

export const card: ComponentCard = {
  name: "ToggleGroup",
  group: "Actions",
  height: 260,
  render: () => (
    <div>
      {variants.map((variant) => (
        <Row key={variant} label={variant}>
          <ToggleGroup type="single" variant={variant} defaultValue="1h">
            {["1m", "5m", "1h", "1d"].map((v) => (
              <ToggleGroupItem key={v} value={v}>
                {v}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup type="multiple" variant={variant} defaultValue={["left"]}>
            <ToggleGroupItem value="left" aria-label="Left">
              <AlignLeft />
            </ToggleGroupItem>
            <ToggleGroupItem value="center" aria-label="Center">
              <AlignCenter />
            </ToggleGroupItem>
            <ToggleGroupItem value="right" aria-label="Right">
              <AlignRight />
            </ToggleGroupItem>
          </ToggleGroup>
        </Row>
      ))}
      <Row label="size">
        {(["sm", "default", "lg"] as const).map((size) => (
          <ToggleGroup key={size} type="single" variant="outline" size={size} defaultValue="a">
            <ToggleGroupItem value="a">A</ToggleGroupItem>
            <ToggleGroupItem value="b">B</ToggleGroupItem>
          </ToggleGroup>
        ))}
        <ToggleGroup type="single" variant="outline" spacing={2} defaultValue="a">
          <ToggleGroupItem value="a">Spaced</ToggleGroupItem>
          <ToggleGroupItem value="b">Spaced</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup type="single" variant="outline" disabled defaultValue="a">
          <ToggleGroupItem value="a">Disabled</ToggleGroupItem>
          <ToggleGroupItem value="b">Disabled</ToggleGroupItem>
        </ToggleGroup>
      </Row>
    </div>
  ),
};
