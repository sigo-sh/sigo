import type { Meta, StoryObj } from "@storybook/react-vite";

import { Badge } from "@sigla/uikit/ui/badge";

function ArrowUpIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" className={className}>
      <path
        d="M12 19V5M12 5L5 12M12 5L19 12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const COLORS = ["default", "brand", "green", "orange", "blue", "red"] as const;
const SIZES = ["sm", "md", "lg"] as const;

const meta: Meta<typeof Badge> = {
  title: "BASE COMPONENTS/Badge",
  component: Badge,
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      description: "Badge 样式类型：default=填充背景、secondary=背景+边框、outline=仅边框",
      options: ["default", "secondary", "outline"],
    },
    color: {
      control: "select",
      description: "Badge 颜色主题",
      options: COLORS,
    },
    size: {
      control: "select",
      description: "Badge 尺寸",
      options: SIZES,
    },
    rounded: {
      control: "select",
      description: "Badge 圆角",
      options: ["default", "full"],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Badge>;

export const Default: Story = {
  args: {
    variant: "default",
    color: "default",
    size: "sm",
    rounded: "default",
    children: "Badge",
  },
};

function VariantBlock({
  variant,
  rounded,
}: {
  variant: "default" | "secondary" | "outline";
  rounded: "default" | "full";
}) {
  return (
    <div className="flex flex-col gap-2">
      {COLORS.map((color) => (
        <div key={color} className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            {SIZES.map((size) => (
              <Badge key={size} variant={variant} color={color} size={size} rounded={rounded}>
                Label
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {SIZES.map((size) => (
              <Badge
                key={`left-${size}`}
                variant={variant}
                color={color}
                size={size}
                rounded={rounded}
                leftIcon={<ArrowUpIcon />}
              >
                Label
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {SIZES.map((size) => (
              <Badge
                key={`right-${size}`}
                variant={variant}
                color={color}
                size={size}
                rounded={rounded}
                rightIcon={<ArrowUpIcon />}
              >
                Label
              </Badge>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function sourceCode(variant: string, rounded: "default" | "full") {
  const roundedProp = rounded === "full" ? ` rounded="full"` : "";
  const lines: string[] = [`import { Badge } from "@sigla/uikit/ui/badge";`];

  for (const color of COLORS) {
    lines.push("");
    lines.push(`// ${color}`);
    for (const size of SIZES) {
      const sizeProp = size === "sm" ? "" : ` size="${size}"`;
      lines.push(
        `<Badge variant="${variant}" color="${color}"${sizeProp}${roundedProp}>Label</Badge>`,
      );
    }
  }

  lines.push("");
  lines.push("// With Icons");
  lines.push(
    `<Badge variant="${variant}" color="default"${roundedProp} leftIcon={<Icon />}>Label</Badge>`,
  );
  lines.push(
    `<Badge variant="${variant}" color="default"${roundedProp} rightIcon={<Icon />}>Label</Badge>`,
  );

  return lines.join("\n");
}

const variantBlockRender: Story["render"] = (args) => (
  <VariantBlock
    variant={(args.variant as "default" | "secondary" | "outline") ?? "default"}
    rounded={(args.rounded as "default" | "full") ?? "default"}
  />
);

// --- Rounded Default ---

export const defaultDemo: Story = {
  args: { variant: "default", rounded: "default" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("default", "default") } } },
};

export const secondaryDemo: Story = {
  args: { variant: "secondary", rounded: "default" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("secondary", "default") } } },
};

export const outlineDemo: Story = {
  args: { variant: "outline", rounded: "default" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("outline", "default") } } },
};

// --- Rounded Full ---

export const defaultRoundedFull: Story = {
  name: "default - Rounded Full",
  args: { variant: "default", rounded: "full" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("default", "full") } } },
};

export const secondaryRoundedFull: Story = {
  name: "secondary - Rounded Full",
  args: { variant: "secondary", rounded: "full" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("secondary", "full") } } },
};

export const outlineRoundedFull: Story = {
  name: "outline - Rounded Full",
  args: { variant: "outline", rounded: "full" },
  render: variantBlockRender,
  parameters: { docs: { source: { code: sourceCode("outline", "full") } } },
};
