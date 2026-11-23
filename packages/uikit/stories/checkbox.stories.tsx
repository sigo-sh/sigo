import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Checkbox } from "../src/ui/checkbox";

type CheckboxStoryArgs = {
  size?: "sm" | "md";
  disabled?: boolean;
  checked?: boolean | "indeterminate";
};

const meta: Meta = {
  title: "BASE COMPONENTS/Checkbox",
  component: Checkbox,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="flex items-start justify-center p-16">
        <Story />
      </div>
    ),
  ],
};

export default meta;

export const Default: StoryObj<CheckboxStoryArgs> = {
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "md"],
      description: "尺寸（sm = 14px / md = 16px）",
    },
    disabled: {
      control: "boolean",
      description: "是否禁用",
    },
    checked: {
      control: "select",
      options: [false, true, "indeterminate"],
      description: "勾选状态",
    },
  },
  args: {
    size: "sm",
    disabled: false,
    checked: false,
  },
  render: ({ size = "sm", disabled = false, checked = false }) => {
    const [value, setValue] = useState<boolean | "indeterminate">(checked ?? false);

    const handleCheckedChange = (next: boolean | "indeterminate") => {
      setValue(next);
    };

    return (
      <Checkbox
        size={size}
        disabled={disabled}
        checked={checked === "indeterminate" ? "indeterminate" : value}
        {...(checked === "indeterminate" ? {} : { onCheckedChange: handleCheckedChange })}
      />
    );
  },
};

export const WithLabel: StoryObj<CheckboxStoryArgs> = {
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "md"],
      description: "尺寸（sm = 14px / md = 16px）",
    },
    disabled: {
      control: "boolean",
      description: "是否禁用",
    },
  },
  args: {
    size: "sm",
    disabled: false,
  },
  render: ({ size, disabled }) => {
    const gap = size === "md" ? "gap-2" : "gap-1.5";
    const textSize = size === "md" ? "text-sm leading-[22px]" : "text-xs leading-[18px]";

    return (
      <div className={`flex items-center ${gap}`}>
        <Checkbox id="terms" size={size} disabled={disabled} />
        <label
          htmlFor="terms"
          className={`${textSize} text-foreground ${disabled ? "text-muted-foreground cursor-not-allowed" : "cursor-pointer"}`}
        >
          服务条款与隐私协议
        </label>
      </div>
    );
  },
};

export const AllStates: StoryObj = {
  render: () => {
    const sizes = ["sm", "md"] as const;
    const states = [
      { label: "未选中", checked: false as const, disabled: false },
      { label: "选中", checked: true as const, disabled: false },
      { label: "半选", checked: "indeterminate" as const, disabled: false },
      { label: "禁用未选中", checked: false as const, disabled: true },
      { label: "禁用选中", checked: true as const, disabled: true },
      { label: "禁用半选", checked: "indeterminate" as const, disabled: true },
    ];

    return (
      <div className="flex gap-4">
        {sizes.map((size) => {
          const gap = size === "md" ? "gap-2" : "gap-1.5";
          const textSize = size === "md" ? "text-sm leading-[22px]" : "text-xs leading-[18px]";
          return (
            <div key={size} className="flex flex-col gap-2">
              <span className="text-muted-foreground text-xs font-medium uppercase">{size}</span>
              {states.map((s) => (
                <div key={s.label} className={`flex items-center ${gap}`}>
                  <Checkbox size={size} checked={s.checked} disabled={s.disabled} />
                  <span
                    className={`${textSize} ${s.disabled ? "text-muted-foreground" : "text-muted-foreground"}`}
                  >
                    {s.label}
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  },
};
