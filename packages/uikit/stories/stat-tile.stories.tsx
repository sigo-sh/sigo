import type { Meta, StoryObj } from "@storybook/react-vite";

import { StatTile } from "../src/patterns/stat-tile";
import { card } from "../src/patterns/stat-tile.card";

const meta: Meta<typeof StatTile> = {
  title: "PATTERNS/StatTile",
  component: StatTile,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof StatTile>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
