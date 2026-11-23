import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDownIcon, MailIcon, SearchIcon } from "lucide-react";

import { Input } from "../src/ui/input";

const meta: Meta<typeof Input> = {
  title: "BASE COMPONENTS/Input",
  component: Input,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "inside", "order"],
    },
    size: {
      control: "select",
      options: ["sm", "md", "lg"],
    },
    align: {
      control: "select",
      options: ["left", "center"],
    },
    destructive: {
      control: "boolean",
    },
  },
};

export default meta;
type Story = StoryObj<typeof Input>;

function OptionDropdown() {
  return (
    <div className="text-foreground flex shrink-0 items-center gap-0.5 text-xs leading-[18px] font-medium">
      <span>Label</span>
      <ChevronDownIcon className="size-4" />
    </div>
  );
}

function SearchInputDemo() {
  const [value, setValue] = useState("");

  return (
    <Input
      className="w-[240px]"
      placeholder="Search"
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      suffix={<SearchIcon className="text-muted-foreground size-4" />}
    />
  );
}

// ---- Default 变体 ----

export const Default: Story = {
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input placeholder="Placeholder text" />
      <Input placeholder="Placeholder text" leftIcon={<MailIcon />} />
      <Input placeholder="Placeholder text" leftIcon={<MailIcon />} suffix={<OptionDropdown />} />
      <Input
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const DefaultCenter: Story = {
  name: "Default - Center Align",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input align="center" placeholder="Placeholder text" />
      <Input align="center" defaultValue="ryan@sigla.exchange" />
    </div>
  ),
};

export const Focus: Story = {
  name: "Default - Focus",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        // eslint-disable-next-line jsx-a11y/no-autofocus -- stories 演示 autoFocus 交互
        autoFocus
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const Search: Story = {
  render: () => <SearchInputDemo />,
};

export const Disabled: Story = {
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        disabled
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const Destructive: Story = {
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        destructive
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        destructive
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

// ---- Label / Hint / Error ----

export const WithLabel: Story = {
  name: "With Label",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        label="Label"
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        label="Label"
        size="lg"
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const WithHint: Story = {
  name: "With Hint",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        label="Label"
        hint="This is a hint text to help user."
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        label="Label"
        hint="This is a hint text to help user."
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        label="Label"
        hint="This is a hint text to help user."
        disabled
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const WithError: Story = {
  name: "With Error",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        label="Label"
        error="This is an error message."
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        label="Label"
        error="This is an error message."
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

// ---- Inside 变体 ----

export const Inside: Story = {
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        variant="inside"
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        variant="inside"
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        variant="inside"
        disabled
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const InsideWithLabelHint: Story = {
  name: "Inside - With Hint",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        variant="inside"
        hint="This is a hint text to help user."
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const InsideDestructive: Story = {
  name: "Inside - Destructive",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        variant="inside"
        error="This is an error message."
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        variant="inside"
        error="This is an error message."
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const InsideCenter: Story = {
  name: "Inside - Center Align",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input variant="inside" align="center" placeholder="Placeholder text" />
      <Input variant="inside" align="center" defaultValue="ryan@sigla.exchange" />
    </div>
  ),
};

// ---- Order 变体 ----

export const Order: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <Input variant="order" size="sm" placeholder="Amount" />
      <Input variant="order" size="sm" defaultValue="200" />
      <Input variant="order" size="sm" disabled placeholder="Amount" />
    </div>
  ),
};

export const OrderDestructive: Story = {
  name: "Order - Destructive",
  render: () => (
    <div className="flex flex-col gap-6">
      <Input variant="order" size="sm" destructive placeholder="Amount" />
      <Input variant="order" size="sm" destructive defaultValue="200" />
    </div>
  ),
};

// ---- Large Size ----

export const Large: Story = {
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        size="lg"
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        size="lg"
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        size="lg"
        disabled
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const LargeWithLabel: Story = {
  name: "Large - With Label & Error",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        size="lg"
        label="Label"
        hint="This is a hint text to help user."
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        size="lg"
        label="Label"
        error="This is an error message."
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

export const LargeInside: Story = {
  name: "Large - Inside",
  render: () => (
    <div className="flex w-[320px] flex-col gap-6">
      <Input
        variant="inside"
        size="lg"
        placeholder="Placeholder text"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
      <Input
        variant="inside"
        size="lg"
        defaultValue="ryan@sigla.exchange"
        leftIcon={<MailIcon />}
        suffix={<OptionDropdown />}
      />
    </div>
  ),
};

// ---- 所有尺寸对比 ----

export const Sizes: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-muted-foreground mb-2 text-xs">sm (order 专用)</p>
        <Input variant="order" size="sm" defaultValue="200" />
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs">md (默认)</p>
        <div className="w-[320px]">
          <Input
            defaultValue="ryan@sigla.exchange"
            leftIcon={<MailIcon />}
            suffix={<OptionDropdown />}
          />
        </div>
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs">lg</p>
        <div className="w-[320px]">
          <Input
            size="lg"
            defaultValue="ryan@sigla.exchange"
            leftIcon={<MailIcon />}
            suffix={<OptionDropdown />}
          />
        </div>
      </div>
    </div>
  ),
};
