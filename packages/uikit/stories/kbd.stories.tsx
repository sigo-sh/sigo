import type { Meta, StoryObj } from "@storybook/react-vite";

import { Kbd } from "../src/ui/kbd";
import { card } from "../src/ui/kbd.card";

const meta: Meta<typeof Kbd> = {
  title: "BASE COMPONENTS/Kbd",
  component: Kbd,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Kbd>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
