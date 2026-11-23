import type { Meta, StoryObj } from "@storybook/react-vite";

import { Menubar } from "../src/ui/menubar";
import { card } from "../src/ui/menubar.card";

const meta: Meta<typeof Menubar> = {
  title: "BASE COMPONENTS/Menubar",
  component: Menubar,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Menubar>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
