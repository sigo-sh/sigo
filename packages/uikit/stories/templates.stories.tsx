import type { Meta, StoryObj } from "@storybook/react-vite";

import { cards } from "../src/patterns/templates.card";

const meta: Meta = {
  title: "PATTERNS/Templates",
};

export default meta;
type Story = StoryObj;

function renderTemplate(name: string): Story {
  const template = cards.find((card) => card.name === name);
  if (!template) throw new Error(`templates.card.tsx 没有 ${name}`);
  return { render: () => <>{template.render()}</> };
}

// 页面模板复用 Templates 组的卡（ADR-0223 决策 7）
export const AppShell = renderTemplate("AppShell");
export const WorkspaceTemplate = renderTemplate("WorkspaceTemplate");
export const IndexTemplate = renderTemplate("IndexTemplate");
export const DashboardTemplate = renderTemplate("DashboardTemplate");
export const SettingsTemplate = renderTemplate("SettingsTemplate");
export const ConversationTemplate = renderTemplate("ConversationTemplate");
