import { Row, type ComponentCard } from "../card";
import { NumberField } from "./number-field";

const noop = (): void => undefined;

export const card: ComponentCard = {
  name: "NumberField",
  group: "Inputs",
  height: 470,
  render: () => (
    <div>
      <Row label="size">
        {(["sm", "md", "lg"] as const).map((size) => (
          <NumberField
            key={size}
            className="w-52"
            size={size}
            label={size}
            value="12.5"
            onChange={noop}
          />
        ))}
      </Row>
      <Row label="layout">
        <NumberField
          className="w-52"
          layout="stacked"
          label="Price"
          value="3420.5"
          onChange={noop}
        />
        <NumberField className="w-52" layout="inline" label="Size" value="0.25" onChange={noop} />
        <NumberField className="w-52" layout="floating" label="Amount" value="" onChange={noop} />
        <NumberField
          className="w-52"
          layout="floating"
          label="Amount"
          value="100"
          onChange={noop}
        />
      </Row>
      <Row label="affix">
        <NumberField
          className="w-52"
          label="Limit price"
          value="3420"
          onChange={noop}
          suffix={<span className="type-label text-muted-foreground">USDC</span>}
        />
        <NumberField
          className="w-52"
          label="Stop loss"
          value="5"
          prefix="-"
          density="unit"
          onChange={noop}
        />
        <NumberField className="w-52" label="Compact" value="1" density="compact" onChange={noop} />
        <NumberField className="w-52" label="Strong" value="42" emphasis="strong" onChange={noop} />
      </Row>
      <Row label="state">
        <NumberField className="w-52" label="Invalid" value="-1" invalid onChange={noop} />
        <NumberField
          className="w-52"
          label="Error"
          value="999999"
          error="Exceeds max size"
          onChange={noop}
        />
        <NumberField className="w-52" label="Disabled" value="1" disabled onChange={noop} />
        <NumberField
          className="w-52"
          label="Placeholder"
          value=""
          placeholder="0.00"
          onChange={noop}
        />
      </Row>
    </div>
  ),
};
