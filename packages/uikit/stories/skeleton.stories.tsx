import type { Meta, StoryObj } from "@storybook/react-vite";

import { Skeleton } from "../src/ui/skeleton";

const meta: Meta<typeof Skeleton> = {
  title: "BASE COMPONENTS/Skeleton",
  component: Skeleton,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Skeleton>;

export const Default: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-8 w-8 rounded-full" />
      <Skeleton className="h-32 w-64" />
    </div>
  ),
};
