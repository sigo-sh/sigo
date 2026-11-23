import type { Meta, StoryObj } from "@storybook/react-vite";

import { Panel } from "../src/patterns/panel";
import { card } from "../src/patterns/panel.card";

const meta: Meta<typeof Panel> = {
  title: "PATTERNS/Panel",
  component: Panel,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Panel>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
