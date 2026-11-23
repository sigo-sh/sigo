import type { Meta, StoryObj } from "@storybook/react-vite";

import { RadioGroup, RadioGroupItem } from "../src/ui/radio-group";

const meta: Meta<typeof RadioGroup> = {
  title: "BASE COMPONENTS/RadioGroup",
  component: RadioGroup,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof RadioGroup>;

export const Default: Story = {
  render: () => (
    <RadioGroup defaultValue="btc">
      <div className="flex items-center gap-2">
        <RadioGroupItem value="btc" id="btc" />
        <label htmlFor="btc" className="text-sm font-medium">
          BTC
        </label>
      </div>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="eth" id="eth" />
        <label htmlFor="eth" className="text-sm font-medium">
          ETH
        </label>
      </div>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="sol" id="sol" />
        <label htmlFor="sol" className="text-sm font-medium">
          SOL
        </label>
      </div>
    </RadioGroup>
  ),
};

export const Disabled: Story = {
  render: () => (
    <RadioGroup defaultValue="btc" disabled>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="btc" id="btc-disabled" />
        <label htmlFor="btc-disabled" className="text-sm font-medium">
          BTC
        </label>
      </div>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="eth" id="eth-disabled" />
        <label htmlFor="eth-disabled" className="text-sm font-medium">
          ETH
        </label>
      </div>
      <div className="flex items-center gap-2">
        <RadioGroupItem value="sol" id="sol-disabled" />
        <label htmlFor="sol-disabled" className="text-sm font-medium">
          SOL
        </label>
      </div>
    </RadioGroup>
  ),
};
