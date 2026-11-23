import React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "../src/ui/popover";

type PopoverStoryArgs = {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  open?: boolean;
};

const popoverArgTypes = {
  side: {
    control: "select",
    options: ["top", "bottom", "left", "right"],
    description: "弹出方向",
  },
  align: {
    control: "select",
    options: ["start", "center", "end"],
    description: "对齐方式",
  },
  sideOffset: {
    control: { type: "number", min: 0, max: 20 },
    description: "与触发器的间距（px）",
  },
  open: {
    control: "boolean",
    description: "是否始终展开（调试用）",
  },
} as const;

const meta: Meta<typeof PopoverContent> = {
  title: "BASE COMPONENTS/Popover",
  component: PopoverContent,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="flex min-h-[400px] items-center justify-center p-16">
        <Story />
      </div>
    ),
  ],
};

export default meta;

export const Default: StoryObj<PopoverStoryArgs> = {
  argTypes: popoverArgTypes,
  args: {
    side: "bottom",
    align: "start",
    sideOffset: 4,
    open: false,
  },
  render: ({ side = "bottom", align = "start", sideOffset = 4, open }) => (
    <Popover {...(open ? { open: true } : {})}>
      <PopoverTrigger asChild>
        <Button variant="outline">Open Popover</Button>
      </PopoverTrigger>
      <PopoverContent side={side} align={align} sideOffset={sideOffset}>
        <p className="text-sm">This is basic popover content.</p>
      </PopoverContent>
    </Popover>
  ),
};

export const WithHeader: StoryObj<PopoverStoryArgs> = {
  argTypes: popoverArgTypes,
  args: {
    side: "bottom",
    align: "start",
    open: true,
  },
  render: ({ side = "bottom", align = "start", open }) => (
    <Popover {...(open ? { open: true } : {})}>
      <PopoverTrigger asChild>
        <Button variant="outline">Open Popover</Button>
      </PopoverTrigger>
      <PopoverContent side={side} align={align}>
        <PopoverHeader>
          <PopoverTitle>Dimensions</PopoverTitle>
          <PopoverDescription>Set the dimensions for the layer.</PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  ),
};

export const WithRichContent: StoryObj<PopoverStoryArgs> = {
  argTypes: popoverArgTypes,
  args: {
    side: "bottom",
    align: "start",
    open: true,
  },
  render: ({ side = "bottom", align = "start", open }) => (
    <Popover {...(open ? { open: true } : {})}>
      <PopoverTrigger asChild>
        <Button variant="outline">Open Popover</Button>
      </PopoverTrigger>
      <PopoverContent side={side} align={align} className="w-[320px]">
        <div className="flex flex-col gap-[6px]">
          <PopoverHeader>
            <PopoverTitle>Dimensions</PopoverTitle>
            <PopoverDescription>Set the dimensions for the layer.</PopoverDescription>
          </PopoverHeader>
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs leading-[18px]">Width</span>
            <div className="border-border bg-card flex h-10 items-center rounded-[8px] border px-3">
              <span className="text-foreground text-sm">100%</span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs leading-[18px]">Height</span>
            <div className="border-border bg-card flex h-10 items-center rounded-[8px] border px-3">
              <span className="text-foreground text-sm">25px</span>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  ),
};
