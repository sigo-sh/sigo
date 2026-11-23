import { Row, type ComponentCard } from "../card";
import { BuyButton, SellButton } from "./buy-sell-button";

export const card: ComponentCard = {
  name: "BuyButton",
  group: "Actions",
  height: 210,
  render: () => (
    <div>
      <Row label="buy">
        <BuyButton>Buy / Long</BuyButton>
        <BuyButton size="small">sm</BuyButton>
        <BuyButton size="large">xl</BuyButton>
        <BuyButton loading>Submitting</BuyButton>
        <BuyButton disabled>Disabled</BuyButton>
      </Row>
      <Row label="sell">
        <SellButton>Sell / Short</SellButton>
        <SellButton size="small">sm</SellButton>
        <SellButton size="large">xl</SellButton>
        <SellButton loading>Submitting</SellButton>
        <SellButton disabled>Disabled</SellButton>
      </Row>
      <Row label="pair">
        <div className="flex w-80 gap-2">
          <BuyButton className="flex-1">Buy</BuyButton>
          <SellButton className="flex-1">Sell</SellButton>
        </div>
      </Row>
    </div>
  ),
};
