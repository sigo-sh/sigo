import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../src/ui/command";
import { card } from "../src/ui/command.card";

const meta: Meta<typeof Command> = {
  title: "BASE COMPONENTS/Command",
  component: Command,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Command>;

// 面板矩阵复用组件卡（ADR-0228 决策 2）
export const Variants: Story = {
  render: () => <>{card.render()}</>,
};

function CommandDialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Open Command
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Search markets…" />
        <CommandList>
          <CommandEmpty>No results</CommandEmpty>
          <CommandGroup heading="Markets">
            <CommandItem>BTC-PERP</CommandItem>
            <CommandItem>ETH-PERP</CommandItem>
            <CommandItem>SOL-PERP</CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}

export const InDialog: Story = {
  render: () => <CommandDialogDemo />,
};
