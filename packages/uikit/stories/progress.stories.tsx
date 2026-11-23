import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import { Progress } from "../src/ui/progress";

const meta: Meta<typeof Progress> = {
  title: "BASE COMPONENTS/Progress",
  component: Progress,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Progress>;

export const Default: Story = {
  args: {
    value: 60,
  },
};

export const Empty: Story = {
  args: {
    value: 0,
  },
};

export const Full: Story = {
  args: {
    value: 100,
  },
};

export const Interactive: Story = {
  render: () => {
    const [value, setValue] = useState(50);
    return (
      <div className="flex w-full max-w-sm flex-col gap-4">
        <Progress value={value} />
        <p className="text-muted-foreground text-center text-sm">{value}%</p>
        <div className="flex justify-center gap-2">
          <Button
            variant="secondary"
            size="small"
            onClick={() => setValue((v) => Math.max(0, v - 10))}
          >
            -10
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={() => setValue((v) => Math.min(100, v + 10))}
          >
            +10
          </Button>
        </div>
      </div>
    );
  },
};
