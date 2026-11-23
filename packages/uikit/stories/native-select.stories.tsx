import type { Meta, StoryObj } from "@storybook/react-vite";

import { NativeSelect } from "../src/ui/native-select";
import { card } from "../src/ui/native-select.card";

const meta: Meta<typeof NativeSelect> = {
  title: "BASE COMPONENTS/NativeSelect",
  component: NativeSelect,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof NativeSelect>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
