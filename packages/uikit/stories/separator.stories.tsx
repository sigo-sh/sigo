import type { Meta, StoryObj } from "@storybook/react-vite";

import { Separator } from "../src/ui/separator";

const meta: Meta<typeof Separator> = {
  title: "BASE COMPONENTS/Separator",
  component: Separator,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Separator>;

export const Horizontal: Story = {
  render: () => <Separator />,
};

export const Vertical: Story = {
  render: () => (
    <div className="flex h-8 items-center gap-4">
      <span className="text-sm">Left</span>
      <Separator orientation="vertical" />
      <span className="text-sm">Right</span>
    </div>
  ),
};

export const WithContent: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div>
        <h4 className="text-sm font-medium">Section One</h4>
        <p className="text-muted-foreground text-sm">Content for section one.</p>
      </div>
      <Separator />
      <div>
        <h4 className="text-sm font-medium">Section Two</h4>
        <p className="text-muted-foreground text-sm">Content for section two.</p>
      </div>
      <Separator />
      <div>
        <h4 className="text-sm font-medium">Section Three</h4>
        <p className="text-muted-foreground text-sm">Content for section three.</p>
      </div>
    </div>
  ),
};
