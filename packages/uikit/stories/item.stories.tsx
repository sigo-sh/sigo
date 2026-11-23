import type { Meta, StoryObj } from "@storybook/react-vite";

import { Item } from "../src/ui/item";
import { card } from "../src/ui/item.card";

const meta: Meta<typeof Item> = {
  title: "BASE COMPONENTS/Item",
  component: Item,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Item>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
