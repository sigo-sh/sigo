import type { Meta, StoryObj } from "@storybook/react-vite";

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "../src/ui/resizable";

function Pane({ label }: { label: string }) {
  return (
    <div className="text-body text-muted-foreground flex h-full items-center justify-center">
      {label}
    </div>
  );
}

const meta: Meta<typeof ResizablePanelGroup> = {
  title: "BASE COMPONENTS/Resizable",
  component: ResizablePanelGroup,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof ResizablePanelGroup>;

export const Horizontal: Story = {
  render: () => (
    <div className="rounded-container border-border h-64 max-w-2xl overflow-hidden border">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize="65%">
          <Pane label="Chart" />
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="35%">
          <Pane label="Order book" />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  ),
};

export const Vertical: Story = {
  render: () => (
    <div className="rounded-container border-border h-80 max-w-2xl overflow-hidden border">
      <ResizablePanelGroup orientation="vertical">
        <ResizablePanel defaultSize="70%">
          <Pane label="Chart" />
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="30%">
          <Pane label="Positions" />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  ),
};
