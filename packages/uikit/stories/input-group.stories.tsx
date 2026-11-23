import type { Meta, StoryObj } from "@storybook/react-vite";

import { InputGroup, InputGroupAddon, InputGroupInput } from "../src/ui/input-group";

const meta: Meta<typeof InputGroup> = {
  title: "BASE COMPONENTS/InputGroup",
  component: InputGroup,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof InputGroup>;

export const WithPrefix: Story = {
  render: () => (
    <InputGroup>
      <InputGroupAddon align="inline-start">$</InputGroupAddon>
      <InputGroupInput placeholder="Amount" />
    </InputGroup>
  ),
};

export const WithSuffix: Story = {
  render: () => (
    <InputGroup>
      <InputGroupInput placeholder="Amount" />
      <InputGroupAddon align="inline-end">USD</InputGroupAddon>
    </InputGroup>
  ),
};
