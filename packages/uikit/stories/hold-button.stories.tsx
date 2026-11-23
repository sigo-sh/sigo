import type { Meta, StoryObj } from "@storybook/react-vite";

import { HoldButton } from "../src/ui/hold-button";
import { card } from "../src/ui/hold-button.card";

const meta: Meta<typeof HoldButton> = {
  title: "BASE COMPONENTS/HoldButton",
  component: HoldButton,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof HoldButton>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
