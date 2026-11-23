import type { Meta, StoryObj } from "@storybook/react-vite";

import { LocaleProvider } from "@sigla/uikit/ui/locale-provider";
import { SideBadge } from "@sigla/uikit/ui/side-badge";

const meta: Meta<typeof SideBadge> = {
  title: "BASE COMPONENTS/SideBadge",
  component: SideBadge,
  tags: ["autodocs"],
  argTypes: {
    side: {
      control: "select",
      options: ["BUY", "SELL", "LONG", "SHORT"],
    },
  },
};

export default meta;
type Story = StoryObj<typeof SideBadge>;

export const Default: Story = {
  args: {
    side: "BUY",
  },
};

export const AllSides: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <div className="flex items-center gap-1.5">
        <SideBadge side="BUY" />
        <span className="text-muted-foreground text-sm">BUY</span>
      </div>
      <div className="flex items-center gap-1.5">
        <SideBadge side="SELL" />
        <span className="text-muted-foreground text-sm">SELL</span>
      </div>
      <div className="flex items-center gap-1.5">
        <SideBadge side="LONG" />
        <span className="text-muted-foreground text-sm">LONG</span>
      </div>
      <div className="flex items-center gap-1.5">
        <SideBadge side="SHORT" />
        <span className="text-muted-foreground text-sm">SHORT</span>
      </div>
    </div>
  ),
};

export const WithLabels: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <SideBadge side="BUY" buyLabel="买" sellLabel="卖" />
      <SideBadge side="SELL" buyLabel="买" sellLabel="卖" />
    </div>
  ),
};

export const WithLocaleProvider: Story = {
  render: () => (
    <LocaleProvider config={{ sideBadge: { buyLabel: "買", sellLabel: "賣" } }}>
      <div className="flex items-center gap-4">
        <SideBadge side="LONG" />
        <SideBadge side="SHORT" />
      </div>
    </LocaleProvider>
  ),
};
