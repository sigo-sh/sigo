import type { Meta, StoryObj } from "@storybook/react-vite";
import { Check } from "lucide-react";

import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "../src/ui/avatar";

const SAMPLE_IMAGE = "https://github.com/shadcn.png";

const meta: Meta<typeof Avatar> = {
  title: "BASE COMPONENTS/Avatar",
  component: Avatar,
  tags: ["autodocs"],
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "default", "lg"],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Avatar>;

export const WithImage: Story = {
  args: { size: "default" },
  render: (args) => (
    <Avatar {...args}>
      <AvatarImage src={SAMPLE_IMAGE} alt="user" />
      <AvatarFallback>CN</AvatarFallback>
    </Avatar>
  ),
};

export const WithFallback: Story = {
  render: () => (
    <Avatar>
      <AvatarFallback>EX</AvatarFallback>
    </Avatar>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      {(["sm", "default", "lg"] as const).map((size) => (
        <Avatar key={size} size={size}>
          <AvatarImage src={SAMPLE_IMAGE} alt={size} />
          <AvatarFallback>{size.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
      ))}
    </div>
  ),
};

export const FallbackSizes: Story = {
  name: "Fallback Sizes",
  render: () => (
    <div className="flex items-center gap-4">
      {(["sm", "default", "lg"] as const).map((size) => (
        <Avatar key={size} size={size}>
          <AvatarFallback>{size.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
      ))}
    </div>
  ),
};

export const WithBadge: Story = {
  render: () => (
    <div className="flex items-center gap-6">
      {(["sm", "default", "lg"] as const).map((size) => (
        <Avatar key={size} size={size}>
          <AvatarImage src={SAMPLE_IMAGE} alt={size} />
          <AvatarFallback>{size.charAt(0).toUpperCase()}</AvatarFallback>
          <AvatarBadge>
            <Check />
          </AvatarBadge>
        </Avatar>
      ))}
    </div>
  ),
};

export const Group: Story = {
  render: () => (
    <AvatarGroup>
      <Avatar>
        <AvatarImage src={SAMPLE_IMAGE} alt="user1" />
        <AvatarFallback>A</AvatarFallback>
      </Avatar>
      <Avatar>
        <AvatarImage src={SAMPLE_IMAGE} alt="user2" />
        <AvatarFallback>B</AvatarFallback>
      </Avatar>
      <Avatar>
        <AvatarFallback>C</AvatarFallback>
      </Avatar>
      <AvatarGroupCount>+3</AvatarGroupCount>
    </AvatarGroup>
  ),
};

export const GroupSizes: Story = {
  name: "Group Sizes",
  render: () => (
    <div className="flex flex-col gap-6">
      {(["sm", "default", "lg"] as const).map((size) => (
        <div key={size} className="flex items-center gap-3">
          <span className="text-muted-foreground w-16 text-sm">{size}</span>
          <AvatarGroup>
            <Avatar size={size}>
              <AvatarImage src={SAMPLE_IMAGE} alt="user1" />
              <AvatarFallback>A</AvatarFallback>
            </Avatar>
            <Avatar size={size}>
              <AvatarFallback>B</AvatarFallback>
            </Avatar>
            <Avatar size={size}>
              <AvatarFallback>C</AvatarFallback>
            </Avatar>
            <AvatarGroupCount>+5</AvatarGroupCount>
          </AvatarGroup>
        </div>
      ))}
    </div>
  ),
};
