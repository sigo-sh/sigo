import type { Meta, StoryObj } from "@storybook/react-vite";

import { SegmentedToggleGroup } from "../src/ui/segmented-toggle-group";
import { card } from "../src/ui/segmented-toggle-group.card";

const meta: Meta<typeof SegmentedToggleGroup> = {
  title: "BASE COMPONENTS/SegmentedToggleGroup",
  component: SegmentedToggleGroup,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof SegmentedToggleGroup>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
