import type { Meta, StoryObj } from "@storybook/react-vite";

import { PageHeader } from "../src/patterns/page-header";
import { card } from "../src/patterns/page-header.card";

const meta: Meta<typeof PageHeader> = {
  title: "PATTERNS/PageHeader",
  component: PageHeader,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof PageHeader>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
