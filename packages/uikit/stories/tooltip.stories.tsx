import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipDescription,
  TooltipProvider,
  TooltipTitle,
  TooltipTrigger,
} from "../src/ui/tooltip";

const meta: Meta<typeof Tooltip> = {
  title: "BASE COMPONENTS/Tooltip",
  component: Tooltip,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <TooltipProvider>
        <Story />
      </TooltipProvider>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof Tooltip>;

export const ShortcutApi: Story = {
  render: () => (
    <div className="flex flex-col gap-6 p-8">
      <div className="flex flex-wrap items-center gap-4">
        <Tooltip title="Shortcut API keeps simple tooltip usage compact.">
          <Button variant="outline" size="small">
            Title
          </Button>
        </Tooltip>

        <Tooltip content="Use content when title is not the right semantic name." placement="top">
          <Button variant="outline" size="small">
            Content
          </Button>
        </Tooltip>

        <Tooltip title="No arrow tooltip" placement="right" arrow={false}>
          <Button variant="outline" size="small">
            No arrow
          </Button>
        </Tooltip>

        <Tooltip title="This tooltip is disabled." placement="bottom" disabled>
          <Button variant="outline" size="small">
            Disabled
          </Button>
        </Tooltip>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Tooltip
          placement="bottom"
          align="start"
          title={
            <div className="flex flex-col gap-1">
              <TooltipTitle>Shortcut with rich content</TooltipTitle>
              <TooltipDescription>
                The title prop can receive any React node while preserving default shortcut styles.
              </TooltipDescription>
            </div>
          }
        >
          <Button variant="outline" size="small">
            Rich title
          </Button>
        </Tooltip>

        <Tooltip
          placement="top"
          title="Custom content props"
          className="z-[70]"
          arrowClassName="fill-tooltip"
          contentProps={{
            sideOffset: 8,
            className: "!bg-tooltip !text-tooltip-foreground border border-border",
          }}
        >
          <Button variant="outline" size="small">
            contentProps
          </Button>
        </Tooltip>
      </div>
    </div>
  ),
};

const PositionGrid = ({ color }: { color?: "default" | "inverted" }) => {
  const btn = (side: "top" | "bottom" | "left" | "right", align: "start" | "center" | "end") => {
    let label: string = side;
    if (align !== "center") {
      label = `${side}-${align}`;
    }

    return (
      <Tooltip key={label}>
        <TooltipTrigger asChild>
          <Button variant="outline" size="small" className="w-full justify-center">
            {label}
          </Button>
        </TooltipTrigger>
        <TooltipContent
          side={side}
          align={align}
          {...(color ? { color } : {})}
          avoidCollisions={false}
        >
          <p>Tooltip aligned to {label}</p>
        </TooltipContent>
      </Tooltip>
    );
  };

  return (
    <div className="mx-auto grid max-w-[620px] grid-cols-5 items-center gap-2 p-8 sm:p-16">
      <div />
      {btn("top", "start")}
      {btn("top", "center")}
      {btn("top", "end")}
      <div />
      {btn("left", "start")}
      <div className="col-span-3" />
      {btn("right", "start")}
      {btn("left", "center")}
      <div className="col-span-3" />
      {btn("right", "center")}
      {btn("left", "end")}
      <div className="col-span-3" />
      {btn("right", "end")}
      <div />
      {btn("bottom", "start")}
      {btn("bottom", "center")}
      {btn("bottom", "end")}
      <div />
    </div>
  );
};

export const AllPositions: Story = {
  render: () => <PositionGrid />,
};

export const AllPositionsInverted: Story = {
  render: () => <PositionGrid color="inverted" />,
};

export const WithTitleInverted: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="small">
          Hover me
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" color="inverted">
        <TooltipTitle>This is a tooltip</TooltipTitle>
        <TooltipDescription>
          Tooltips are used to describe or identify an element. In most scenarios, tooltips help the
          user understand meaning, function or alt-text.
        </TooltipDescription>
      </TooltipContent>
    </Tooltip>
  ),
};

export const NoArrowVariants: Story = {
  render: () => (
    <div className="flex gap-4 p-8">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="small">
            Default
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" showArrow={false}>
          <p>No arrow tooltip</p>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="small">
            Inverted
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" color="inverted" showArrow={false}>
          <p>No arrow tooltip</p>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="small">
            With Title
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" showArrow={false}>
          <TooltipTitle>This is a tooltip</TooltipTitle>
          <TooltipDescription>
            Tooltips are used to describe or identify an element.
          </TooltipDescription>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="small">
            With Title Inverted
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" color="inverted" showArrow={false}>
          <TooltipTitle>This is a tooltip</TooltipTitle>
          <TooltipDescription>
            Tooltips are used to describe or identify an element.
          </TooltipDescription>
        </TooltipContent>
      </Tooltip>
    </div>
  ),
};
