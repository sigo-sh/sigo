import type { Meta, StoryObj } from "@storybook/react-vite";

import { EmptyState } from "../src/patterns/empty-state";
import { card } from "../src/patterns/empty-state.card";

const meta: Meta<typeof EmptyState> = {
  title: "PATTERNS/EmptyState",
  component: EmptyState,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof EmptyState>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
