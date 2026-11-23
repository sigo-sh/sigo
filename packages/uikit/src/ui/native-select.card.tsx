import { Row, type ComponentCard } from "../card";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "./native-select";

export const card: ComponentCard = {
  name: "NativeSelect",
  group: "Inputs",
  height: 180,
  render: () => (
    <div>
      <Row label="size">
        <NativeSelect size="sm" defaultValue="usdc" aria-label="Small">
          <NativeSelectOption value="usdc">USDC</NativeSelectOption>
          <NativeSelectOption value="usdt">USDT</NativeSelectOption>
        </NativeSelect>
        <NativeSelect defaultValue="usdc" aria-label="Default">
          <NativeSelectOption value="usdc">USDC</NativeSelectOption>
          <NativeSelectOption value="usdt">USDT</NativeSelectOption>
        </NativeSelect>
      </Row>
      <Row label="group">
        <NativeSelect defaultValue="eth" aria-label="Grouped">
          <NativeSelectOptGroup label="Perps">
            <NativeSelectOption value="btc">BTC-PERP</NativeSelectOption>
            <NativeSelectOption value="eth">ETH-PERP</NativeSelectOption>
          </NativeSelectOptGroup>
          <NativeSelectOptGroup label="Spot">
            <NativeSelectOption value="hype">HYPE/USDC</NativeSelectOption>
          </NativeSelectOptGroup>
        </NativeSelect>
      </Row>
      <Row label="state">
        <NativeSelect aria-invalid defaultValue="a" aria-label="Invalid">
          <NativeSelectOption value="a">Invalid</NativeSelectOption>
        </NativeSelect>
        <NativeSelect disabled defaultValue="a" aria-label="Disabled">
          <NativeSelectOption value="a">Disabled</NativeSelectOption>
        </NativeSelect>
      </Row>
    </div>
  ),
};
