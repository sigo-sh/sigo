import type { Meta, StoryObj } from "@storybook/react-vite";

import { Input } from "../src/ui/input";
import { Label } from "../src/ui/label";

const meta: Meta<typeof Label> = {
  title: "BASE COMPONENTS/Label",
  component: Label,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Label>;

export const Default: Story = {
  render: () => <Label>Email address</Label>,
};

export const WithInput: Story = {
  render: () => (
    <div className="grid w-full max-w-sm gap-1.5">
      <Label htmlFor="email">Email</Label>
      <Input id="email" type="email" placeholder="Enter your email" />
    </div>
  ),
};
