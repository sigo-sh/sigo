import { Row, type ComponentCard } from "../card";
import { AssetAvatar } from "./asset-avatar";

const symbols = ["USDC", "HYPE", "BTC", "ETH", "SOL", "ARB"];

export const card: ComponentCard = {
  name: "AssetAvatar",
  group: "Display",
  height: 190,
  render: () => (
    <div>
      <Row label="symbol">
        {symbols.map((s) => (
          <AssetAvatar key={s} symbol={s} />
        ))}
      </Row>
      <Row label="size">
        {[16, 20, 24, 32, 40, 48].map((size) => (
          <AssetAvatar key={size} symbol="HYPE" size={size} />
        ))}
      </Row>
    </div>
  ),
};
