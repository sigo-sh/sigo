import { Row, type ComponentCard } from "../card";
import { SideBadge } from "./side-badge";

export const card: ComponentCard = {
  name: "SideBadge",
  group: "Display",
  height: 150,
  render: () => (
    <div>
      <Row label="buy side">
        <SideBadge side="BUY" />
        <SideBadge side="LONG" />
      </Row>
      <Row label="sell side">
        <SideBadge side="SELL" />
        <SideBadge side="SHORT" />
      </Row>
      <Row label="custom label">
        <SideBadge side="LONG" buyLabel="L" />
        <SideBadge side="SHORT" sellLabel="S" />
      </Row>
    </div>
  ),
};
