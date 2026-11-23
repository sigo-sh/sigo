import type { Meta, StoryObj } from "@storybook/react-vite";

import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";

const meta: Meta = {
  title: "BASE COMPONENTS/BuySellButton",
  tags: ["autodocs"],
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "default", "lg", "xl"],
    },
    radius: {
      control: "select",
      options: ["default", "full"],
    },
    disabled: {
      control: "boolean",
    },
  },
};

export default meta;
type Story = StoryObj;

export const AllSizes: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        {(["small", "regular", "large"] as const).map((size) => (
          <BuyButton key={size} size={size}>
            Buy / Long
          </BuyButton>
        ))}
      </div>
      <div className="flex items-center gap-3">
        {(["small", "regular", "large"] as const).map((size) => (
          <SellButton key={size} size={size}>
            Sell / Short
          </SellButton>
        ))}
      </div>
    </div>
  ),
  parameters: {
    docs: {
      source: {
        code: `import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";

<BuyButton size="small">Buy / Long</BuyButton>
<BuyButton size="default">Buy / Long</BuyButton>
<BuyButton size="large">Buy / Long</BuyButton>
<BuyButton size="xl">Buy / Long</BuyButton>

<SellButton size="small">Sell / Short</SellButton>
<SellButton size="default">Sell / Short</SellButton>
<SellButton size="large">Sell / Short</SellButton>
<SellButton size="xl">Sell / Short</SellButton>`,
      },
    },
  },
};

export const Disabled: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <BuyButton size="large" disabled>
        Buy / Long
      </BuyButton>
      <SellButton size="large" disabled>
        Sell / Short
      </SellButton>
    </div>
  ),
  parameters: {
    docs: {
      source: {
        code: `<BuyButton size="large" disabled>Buy / Long</BuyButton>
<SellButton size="large" disabled>Sell / Short</SellButton>`,
      },
    },
  },
};

export const Pair: Story = {
  name: "Buy & Sell Pair",
  render: () => (
    <div className="flex w-[400px] items-center gap-2.5">
      <BuyButton size="large" className="flex-1">
        Buy / Long
      </BuyButton>
      <SellButton size="large" className="flex-1">
        Sell / Short
      </SellButton>
    </div>
  ),
  parameters: {
    docs: {
      source: {
        code: `import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";

<div className="flex items-center gap-2.5">
  <BuyButton size="large" className="flex-1">Buy / Long</BuyButton>
  <SellButton size="large" className="flex-1">Sell / Short</SellButton>
</div>`,
      },
    },
  },
};
