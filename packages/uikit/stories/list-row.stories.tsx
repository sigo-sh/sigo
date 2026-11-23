import type { Meta, StoryObj } from "@storybook/react-vite";

import { ListRow } from "../src/patterns/list-row";
import { card } from "../src/patterns/list-row.card";

const meta: Meta<typeof ListRow> = {
  title: "PATTERNS/ListRow",
  component: ListRow,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof ListRow>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
