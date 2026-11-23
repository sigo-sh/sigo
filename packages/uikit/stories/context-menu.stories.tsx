import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "../src/ui/context-menu";
import { card } from "../src/ui/context-menu.card";

const meta: Meta<typeof ContextMenu> = {
  title: "BASE COMPONENTS/ContextMenu",
  component: ContextMenu,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof ContextMenu>;

export const Interactive: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="rounded-container border-border text-body text-muted-foreground flex h-32 w-72 items-center justify-center border border-dashed">
        Right click here
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>
          Copy Price <ContextMenuShortcut>⌘C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem>Set Alert</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem>Close Position</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
};

// 打开态矩阵复用组件卡（ADR-0228 决策 2）
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};
