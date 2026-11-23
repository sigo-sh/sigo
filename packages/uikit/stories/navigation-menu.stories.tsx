import type { Meta, StoryObj } from "@storybook/react-vite";

import { NavigationMenu } from "../src/ui/navigation-menu";
import { card } from "../src/ui/navigation-menu.card";

const meta: Meta<typeof NavigationMenu> = {
  title: "BASE COMPONENTS/NavigationMenu",
  component: NavigationMenu,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof NavigationMenu>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
