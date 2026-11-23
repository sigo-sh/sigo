import type { Meta, StoryObj } from "@storybook/react-vite";

import { LogoLoading } from "../src/ui/logo-loading";
import { card } from "../src/ui/logo-loading.card";

const meta: Meta<typeof LogoLoading> = {
  title: "BASE COMPONENTS/LogoLoading",
  component: LogoLoading,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof LogoLoading>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
