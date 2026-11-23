import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../src/ui/hover-card";

const meta: Meta<typeof HoverCard> = {
  title: "BASE COMPONENTS/HoverCard",
  component: HoverCard,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof HoverCard>;

export const Default: Story = {
  render: () => (
    <HoverCard>
      <HoverCardTrigger asChild>
        <Button variant="link">Hover me</Button>
      </HoverCardTrigger>
      <HoverCardContent>
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">HoverCard Title</h4>
          <p className="text-muted-foreground text-sm">
            This is some informational content that appears when you hover over the trigger.
          </p>
        </div>
      </HoverCardContent>
    </HoverCard>
  ),
};
