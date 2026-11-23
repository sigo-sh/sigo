import type { Meta, StoryObj } from "@storybook/react-vite";

import { SettingsSection } from "../src/patterns/settings";
import { card } from "../src/patterns/settings.card";

const meta: Meta<typeof SettingsSection> = {
  title: "PATTERNS/Settings",
  component: SettingsSection,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof SettingsSection>;

// 变体矩阵复用组件卡（ADR-0228 决策 2），不再抄第二份
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
