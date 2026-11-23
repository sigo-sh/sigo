import type { Meta, StoryObj } from "@storybook/react-vite";

import { DataTable } from "../src/patterns/data-table";
import { card } from "../src/patterns/data-table.card";

const meta: Meta<typeof DataTable> = {
  title: "PATTERNS/DataTable",
  component: DataTable,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof DataTable>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
