import type { Meta, StoryObj } from "@storybook/react-vite";

import { NumberField } from "../src/ui/number-field";
import { card } from "../src/ui/number-field.card";

const meta: Meta<typeof NumberField> = {
  title: "BASE COMPONENTS/NumberField",
  component: NumberField,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof NumberField>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
