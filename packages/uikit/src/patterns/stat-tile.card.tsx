import type { ComponentCard } from "../card";
import { StatTile, StatTileGroup } from "./stat-tile";

export const card: ComponentCard = {
  name: "StatTile",
  group: "Patterns",
  height: 300,
  render: () => (
    <div className="flex flex-col gap-4">
      <StatTileGroup>
        <StatTile label="Account value" value="$24,816.03" change="+$412.80 (1.69%)" tone="long" />
        <StatTile label="Unrealized PnL" value="+$1,204.55" change="Across 3 positions" />
        <StatTile label="Margin used" value="$6,102.40" change="24.6% of equity" />
        <StatTile label="30d volume" value="$1.42M" change="Tier 2 · 0.035% taker" />
      </StatTileGroup>
      <StatTileGroup>
        <StatTile
          size="primary"
          label="Account value"
          value="$128,402.17"
          change="−$1,240.10 (0.96%)"
          tone="short"
        />
        <StatTile label="Free collateral" value="$41,070.88" change="32.0% of equity" />
      </StatTileGroup>
    </div>
  ),
};
