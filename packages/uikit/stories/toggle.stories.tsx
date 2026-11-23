import React, { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Star } from "lucide-react";

import { Toggle } from "../src/ui/toggle";

function CircleIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" className={className}>
      <path
        d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const meta: Meta<typeof Toggle> = {
  title: "BASE COMPONENTS/Toggle",
  component: Toggle,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      description: "Toggle 的变体",
      options: ["default", "outline"],
    },
    size: {
      control: "select",
      description: "Toggle 的尺寸",
      options: ["sm", "default", "lg"],
    },
    disabled: {
      control: "boolean",
      description: "禁用状态",
    },
    checked: {
      control: "boolean",
      description: "是否选中",
    },
    label: {
      control: "text",
      description: "文字标签，为空时为纯 icon 模式",
    },
  },
};

export default meta;
type Story = StoryObj<typeof Toggle>;

export const Default: Story = {
  args: {
    variant: "default",
    size: "default",
    iconInstance: <CircleIcon />,
    label: "Button",
  },
};

const demoStyles = `
  .sigla-toggle-hover[data-slot="toggle"] { background: var(--fill) !important; color: var(--foreground) !important; }
  .sigla-toggle-outline-hover[data-slot="toggle"] { background: var(--fill) !important; color: var(--foreground) !important; border-color: var(--border) !important; }
`;

const STATES = [
  { state: "Default", disabled: false },
  { state: "Hover", disabled: false },
  { state: "Disable", disabled: true },
] as const;

const stateDecorator = (Story: React.ComponentType) => (
  <>
    <style>{demoStyles}</style>
    <Story />
  </>
);

function variantSourceCode(variant: string) {
  const sizes = ["sm", "default", "lg"] as const;
  const states = [
    { label: "Default", props: "" },
    { label: "Disabled", props: " disabled" },
  ];

  const lines: string[] = [`import { Toggle } from "@sigla/uikit/ui/toggle";`];

  for (const { label, props } of states) {
    lines.push("");
    lines.push(`// ${label} - Unchecked`);
    for (const size of sizes) {
      const sizeProp = size === "default" ? "" : ` size="${size}"`;
      const variantProp = variant === "default" ? "" : ` variant="${variant}"`;
      lines.push(
        `<Toggle${variantProp}${sizeProp}${props} iconInstance={<Icon />} label="Button" />`,
      );
    }
    lines.push("");
    lines.push(`// ${label} - Checked`);
    for (const size of sizes) {
      const sizeProp = size === "default" ? "" : ` size="${size}"`;
      const variantProp = variant === "default" ? "" : ` variant="${variant}"`;
      lines.push(
        `<Toggle${variantProp}${sizeProp}${props} checked iconInstance={<Icon />} label="Button" />`,
      );
    }
  }

  return lines.join("\n");
}

const favoriteSourceCode = `import { Toggle } from "@sigla/uikit/ui/toggle";
import { Star } from "lucide-react";

// Favorite - 使用者自行控制 icon 颜色
const [checked, setChecked] = useState(false);

<Toggle
  checked={checked}
  onCheckedChange={setChecked}
  iconInstance={
    <Star
      className={checked ? "text-primary" : "text-muted-foreground"}
      fill={checked ? "currentColor" : "none"}
    />
  }
/>`;

function ToggleGrid({ variant }: { variant: "default" | "outline" }) {
  const hoverClass = variant === "outline" ? "sigla-toggle-outline-hover" : "sigla-toggle-hover";

  return (
    <div
      className="grid items-center gap-3"
      style={{ gridTemplateColumns: "80px repeat(3, auto) 32px repeat(3, auto)" }}
    >
      {/* 分组标题 */}
      <div />
      <p className="text-muted-foreground col-span-3 text-center text-[10px] font-medium">
        Unchecked
      </p>
      <div />
      <p className="text-muted-foreground col-span-3 text-center text-[10px] font-medium">
        Checked
      </p>

      {/* 列标题 */}
      <div />
      {(["sm", "md", "lg"] as const).map((s) => (
        <p key={`off-${s}`} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}
      <div />
      {(["sm", "md", "lg"] as const).map((s) => (
        <p key={`on-${s}`} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}

      {/* 状态行 */}
      {STATES.map(({ state, disabled }) => (
        <React.Fragment key={state}>
          <p className="text-muted-foreground self-center text-[10px]">{state}</p>
          {/* Unchecked: sm, default, lg */}
          {(["sm", "default", "lg"] as const).map((size) => (
            <Toggle
              key={`off-${state}-${size}`}
              variant={variant}
              size={size}
              checked={false}
              disabled={disabled}
              iconInstance={<CircleIcon />}
              label="Button"
              className={state === "Hover" ? hoverClass : undefined}
            />
          ))}
          <div />
          {/* Checked: sm, default, lg */}
          {(["sm", "default", "lg"] as const).map((size) => (
            <Toggle
              key={`on-${state}-${size}`}
              variant={variant}
              size={size}
              checked
              disabled={disabled}
              iconInstance={<CircleIcon />}
              label="Button"
              className={state === "Hover" ? hoverClass : undefined}
            />
          ))}
        </React.Fragment>
      ))}
    </div>
  );
}

export const DefaultVariant: Story = {
  name: "Default",
  decorators: [stateDecorator],
  render: () => <ToggleGrid variant="default" />,
  parameters: { docs: { source: { code: variantSourceCode("default") } } },
};

export const OutlineVariant: Story = {
  name: "Outline",
  decorators: [stateDecorator],
  render: () => <ToggleGrid variant="outline" />,
  parameters: { docs: { source: { code: variantSourceCode("outline") } } },
};

function FavoriteDemo() {
  const [checked, setChecked] = useState(false);
  return (
    <div className="flex items-center gap-6">
      <div className="flex flex-col items-center gap-1">
        <p className="text-muted-foreground text-[10px]">Interactive</p>
        <Toggle
          checked={checked}
          onCheckedChange={setChecked}
          iconInstance={
            <Star
              className={`size-3 ${checked ? "text-primary" : "text-muted-foreground"}`}
              fill={checked ? "currentColor" : "none"}
            />
          }
        />
      </div>
      <div className="flex flex-col items-center gap-1">
        <p className="text-muted-foreground text-[10px]">Unchecked</p>
        <Toggle
          checked={false}
          iconInstance={<Star className="text-muted-foreground size-3" fill="none" />}
        />
      </div>
      <div className="flex flex-col items-center gap-1">
        <p className="text-muted-foreground text-[10px]">Checked</p>
        <Toggle
          checked
          iconInstance={<Star className="text-primary size-3" fill="currentColor" />}
        />
      </div>
    </div>
  );
}

export const Favorite: Story = {
  name: "Favorite (Icon Only)",
  parameters: { docs: { source: { code: favoriteSourceCode } } },
  render: () => <FavoriteDemo />,
};
