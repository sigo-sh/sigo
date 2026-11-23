import type { Meta, StoryObj } from "@storybook/react-vite";

import { FilterBar } from "../src/patterns/filter-bar";
import { card } from "../src/patterns/filter-bar.card";

const meta: Meta<typeof FilterBar> = {
  title: "PATTERNS/FilterBar",
  component: FilterBar,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof FilterBar>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
