import type { Meta, StoryObj } from "@storybook/react-vite";

import { AspectRatio } from "../src/ui/aspect-ratio";
import { card } from "../src/ui/aspect-ratio.card";

const meta: Meta<typeof AspectRatio> = {
  title: "BASE COMPONENTS/AspectRatio",
  component: AspectRatio,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AspectRatio>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
