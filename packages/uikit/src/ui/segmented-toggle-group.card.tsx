import { Row, type ComponentCard } from "../card";
import { SegmentedToggleGroup, SegmentedToggleGroupItem } from "./segmented-toggle-group";

export const card: ComponentCard = {
  name: "SegmentedToggleGroup",
  group: "Actions",
  height: 110,
  render: () => (
    <div>
      <Row label="unit">
        <SegmentedToggleGroup type="single" defaultValue="usd">
          <SegmentedToggleGroupItem value="usd">$</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="pct">%</SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
      </Row>
      <Row label="options">
        <SegmentedToggleGroup type="single" defaultValue="1h">
          {["1h", "4h", "1d", "1w"].map((v) => (
            <SegmentedToggleGroupItem key={v} value={v}>
              {v}
            </SegmentedToggleGroupItem>
          ))}
        </SegmentedToggleGroup>
        <SegmentedToggleGroup type="single" defaultValue="long" disabled>
          <SegmentedToggleGroupItem value="long">Long</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="short">Short</SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
      </Row>
    </div>
  ),
};
