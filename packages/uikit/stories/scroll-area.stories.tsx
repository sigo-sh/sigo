import type { Meta, StoryObj } from "@storybook/react-vite";

import { ScrollArea, ScrollBar } from "../src/ui/scroll-area";

const meta: Meta<typeof ScrollArea> = {
  title: "BASE COMPONENTS/ScrollArea",
  component: ScrollArea,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof ScrollArea>;

export const Default: Story = {
  render: () => (
    <ScrollArea className="h-40 w-64 rounded-md border">
      <div className="p-4">
        {Array.from({ length: 20 }, (_, i) => (
          <div key={i} className="py-1 text-sm">
            Item {i + 1}
          </div>
        ))}
      </div>
      <ScrollBar orientation="vertical" />
    </ScrollArea>
  ),
};
