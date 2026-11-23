import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";

import { BUTTON_SIZES, BUTTON_VARIANTS, type ButtonVariant } from "@sigla/design-tokens";
import { Button } from "@sigla/uikit/ui/button";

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

const meta: Meta<typeof Button> = {
  title: "BASE COMPONENTS/Button",
  component: Button,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      description: "按钮的变体，决定了按钮的整体风格和用途",
      options: BUTTON_VARIANTS,
    },
    size: {
      control: "select",
      description: "按钮的尺寸，影响按钮的大小和内部元素的布局",
      options: BUTTON_SIZES,
    },
    radius: {
      control: "select",
      description: "按钮的圆角，影响按钮的形状",
      options: ["default", "full"],
    },
    disabled: {
      control: "boolean",
      description: "按钮的禁用状态",
    },
    loading: {
      control: "boolean",
      description: "按钮的加载状态",
    },
  },
};

export default meta;
type Story = StoryObj<typeof Button>;

export const Default: Story = {
  args: {
    variant: "secondary",
    size: "regular",
    radius: "default",
    disabled: false,
    children: "Button",
  },
};

const demoStyles = `
  .sigla-demo-hover[data-variant="primary"] { background: var(--primary) !important; }
  .sigla-demo-focus[data-variant="primary"] { background: var(--primary) !important; box-shadow: 0 0 0 4px var(--ring) !important; }
  .sigla-demo-hover[data-variant="secondary"] { background: var(--fill-2) !important; }
  .sigla-demo-focus[data-variant="secondary"] { box-shadow: 0 0 0 4px var(--ring) !important; }
  .sigla-demo-hover[data-variant="outline"] { background: var(--fill) !important; }
  .sigla-demo-focus[data-variant="outline"] { box-shadow: 0 0 0 4px var(--ring) !important; }
  .sigla-demo-hover[data-variant="ghost"] { background: var(--fill) !important; }
  .sigla-demo-focus[data-variant="ghost"] { box-shadow: 0 0 0 4px var(--ring) !important; }
  .sigla-demo-hover[data-variant="link"] { color: var(--primary) !important; }
  .sigla-demo-hover[data-variant="destructive"] { background: var(--destructive) !important; }
  .sigla-demo-focus[data-variant="destructive"] { background: var(--destructive) !important; box-shadow: 0 0 0 4px var(--destructive) !important; }
`;

const STATES = [
  { state: "Default", disabled: false, loading: false },
  { state: "Hover", disabled: false, loading: false },
  { state: "Focus", disabled: false, loading: false },
  { state: "Loading", disabled: false, loading: true },
  { state: "Disable", disabled: true, loading: false },
] as const;

const stateDecorator = (Story: React.ComponentType) => (
  <>
    <style>{demoStyles}</style>
    <Story />
  </>
);

function variantSourceCode(variant: string, radius: "default" | "full") {
  const sizes = BUTTON_SIZES;
  const radiusProp = radius === "full" ? ` radius="full"` : "";
  const states = [
    { label: "Default", props: "" },
    { label: "Disabled", props: " disabled" },
  ];

  const lines: string[] = [`import { Button } from "@sigla/uikit/ui/button";`];

  for (const { label, props } of states) {
    lines.push("");
    lines.push(`// ${label}`);
    for (const size of sizes) {
      const sizeProp = size === "regular" ? "" : ` size="${size}"`;
      lines.push(
        `<Button variant="${variant}"${sizeProp}${radiusProp}${props} leftIcon={<Icon />} rightIcon={<Icon />}>Button</Button>`,
      );
    }
    lines.push("");
    lines.push(`// ${label} - Icon Only`);
    for (const size of sizes) {
      lines.push(
        `<Button variant="${variant}" size="${size}" iconOnly${radiusProp}${props} leftIcon={<Icon />} />`,
      );
    }
  }

  lines.push("");
  lines.push("// Loading");
  lines.push(`<Button variant="${variant}"${radiusProp} loading>Loading</Button>`);

  return lines.join("\n");
}

function VariantGrid({ variant, radius }: { variant: ButtonVariant; radius: "default" | "full" }) {
  return (
    <div
      className="grid gap-3"
      style={{ gridTemplateColumns: "80px repeat(3, auto) 16px repeat(3, auto)" }}
    >
      <div />
      {BUTTON_SIZES.map((s) => (
        <p key={s} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}
      <div />
      {BUTTON_SIZES.map((s) => (
        <p key={`icon-${s}`} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}

      {STATES.map(({ state, disabled, loading }) => (
        <>
          <p key={`${state}-label`} className="text-muted-foreground self-center text-[10px]">
            {state}
          </p>
          {BUTTON_SIZES.map((size) => (
            <Button
              key={`${state}-${size}`}
              variant={variant}
              size={size}
              radius={radius}
              disabled={disabled}
              loading={loading}
              leftIcon={<CircleIcon />}
              rightIcon={<CircleIcon />}
              className={
                state === "Hover"
                  ? "sigla-demo-hover"
                  : state === "Focus"
                    ? "sigla-demo-focus"
                    : undefined
              }
            >
              Button
            </Button>
          ))}
          <div />
          {BUTTON_SIZES.map((size) => (
            <Button
              key={`${state}-${size}-icon`}
              variant={variant}
              size={size}
              iconOnly
              radius={radius}
              disabled={disabled}
              loading={loading}
              leftIcon={<CircleIcon />}
              className={
                state === "Hover"
                  ? "sigla-demo-hover"
                  : state === "Focus"
                    ? "sigla-demo-focus"
                    : undefined
              }
            />
          ))}
        </>
      ))}
    </div>
  );
}

const variantGridRender: Story["render"] = (args) => (
  <VariantGrid variant={args.variant ?? "secondary"} radius={args.radius ?? "default"} />
);

// --- Radius Default ---

export const Primary: Story = {
  args: { variant: "primary", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("primary", "default") } } },
};

export const Secondary: Story = {
  args: { variant: "secondary", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("secondary", "default") } } },
};

export const Outline: Story = {
  args: { variant: "outline", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("outline", "default") } } },
};

export const Ghost: Story = {
  args: { variant: "ghost", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("ghost", "default") } } },
};

export const Link: Story = {
  args: { variant: "link", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("link", "default") } } },
};

export const Destructive: Story = {
  args: { variant: "destructive", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("destructive", "default") } } },
};

// --- Radius Full ---

export const PrimaryRadiusFull: Story = {
  name: "Primary - Radius Full",
  args: { variant: "primary", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("primary", "full") } } },
};

export const SecondaryRadiusFull: Story = {
  name: "Secondary - Radius Full",
  args: { variant: "secondary", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("secondary", "full") } } },
};

// --- Radius Full ---

export const OutlineRadiusFull: Story = {
  name: "Outline - Radius Full",
  args: { variant: "outline", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("outline", "full") } } },
};

export const GhostRadiusFull: Story = {
  name: "Ghost - Radius Full",
  args: { variant: "ghost", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("ghost", "full") } } },
};

export const LinkRadiusFull: Story = {
  name: "Link - Radius Full",
  args: { variant: "link", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("link", "full") } } },
};

export const DestructiveRadiusFull: Story = {
  name: "Destructive - Radius Full",
  args: { variant: "destructive", radius: "full" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("destructive", "full") } } },
};

// --- 交易方向 / 预测结果（实心涨跌色）---

export const Buy: Story = {
  args: { variant: "buy", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("buy", "default") } } },
};

export const Sell: Story = {
  args: { variant: "sell", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("sell", "default") } } },
};

export const OutcomeYes: Story = {
  args: { variant: "outcomeYes", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("outcomeYes", "default") } } },
};

export const OutcomeNo: Story = {
  args: { variant: "outcomeNo", radius: "default" },
  decorators: [stateDecorator],
  render: variantGridRender,
  parameters: { docs: { source: { code: variantSourceCode("outcomeNo", "default") } } },
};
