import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDown } from "lucide-react";

import { Button } from "../src/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/ui/collapsible";

const meta: Meta<typeof Collapsible> = {
  title: "BASE COMPONENTS/Collapsible",
  component: Collapsible,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Collapsible>;

export const Default: Story = {
  render: () => (
    <Collapsible className="w-64 space-y-2">
      <CollapsibleTrigger asChild>
        <Button variant="outline" className="flex w-full items-center justify-between">
          Toggle content
          <ChevronDown className="size-4" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2">
        <div className="rounded-md border px-4 py-2 text-sm">Item 1</div>
        <div className="rounded-md border px-4 py-2 text-sm">Item 2</div>
        <div className="rounded-md border px-4 py-2 text-sm">Item 3</div>
      </CollapsibleContent>
    </Collapsible>
  ),
};
