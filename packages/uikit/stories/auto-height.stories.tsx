import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutoHeight } from "../src/ui/auto-height";
import { Button } from "../src/ui/button";
import { Skeleton } from "../src/ui/skeleton";

const meta: Meta<typeof AutoHeight> = {
  title: "BASE COMPONENTS/AutoHeight",
  component: AutoHeight,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AutoHeight>;

function AutoHeightDemo() {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="flex w-80 flex-col gap-3">
      <Button variant="secondary" onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Show less" : "Show more"}
      </Button>
      <AutoHeight>
        <div className="bg-card rounded-container flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-full" />
          {expanded ? (
            <>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </>
          ) : null}
        </div>
      </AutoHeight>
    </div>
  );
}

export const ContentSwap: Story = {
  render: () => <AutoHeightDemo />,
};
