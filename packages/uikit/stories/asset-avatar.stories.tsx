import type { Meta, StoryObj } from "@storybook/react-vite";

import { AssetAvatar } from "../src/ui/asset-avatar";
import { card } from "../src/ui/asset-avatar.card";

const meta: Meta<typeof AssetAvatar> = {
  title: "BASE COMPONENTS/AssetAvatar",
  component: AssetAvatar,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AssetAvatar>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
