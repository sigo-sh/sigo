import type { Meta, StoryObj } from "@storybook/react-vite";

import { Spinner } from "../src/ui/spinner";

const meta: Meta<typeof Spinner> = {
  title: "BASE COMPONENTS/Spinner",
  component: Spinner,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Spinner>;

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Spinner className="size-4" />
      <Spinner className="size-6" />
      <Spinner className="size-8" />
    </div>
  ),
};
