import type { Meta, StoryObj } from "@storybook/react-vite";

import { Switch } from "../src/ui/switch";

const meta: Meta<typeof Switch> = {
  title: "BASE COMPONENTS/Switch",
  component: Switch,
  tags: ["autodocs"],
  argTypes: {
    size: {
      control: "select",
      description: "开关的尺寸",
      options: ["sm", "md"],
    },
    disabled: {
      control: "boolean",
      description: "禁用状态",
    },
    label: {
      control: "text",
      description: "标签文字",
    },
    description: {
      control: "text",
      description: "描述文字",
    },
  },
};

export default meta;
type Story = StoryObj<typeof Switch>;

export const Default: Story = {
  args: { size: "sm" },
};

// hover/focus 模拟样式
const demoStyles = `
  .sigla-switch-hover[data-slot="switch"]:not([data-state="checked"]) { background: var(--fill) !important; }
  .sigla-switch-hover[data-slot="switch"][data-state="checked"] { background: var(--primary) !important; }
  .sigla-switch-focus[data-slot="switch"]:not([data-state="checked"]) { background: var(--fill) !important; box-shadow: 0 0 0 4px var(--ring) !important; }
  .sigla-switch-focus[data-slot="switch"][data-state="checked"] { background: var(--primary) !important; box-shadow: 0 0 0 4px var(--ring) !important; }
`;

const STATES = [
  { state: "Default", disabled: false },
  { state: "Hover", disabled: false },
  { state: "Focus", disabled: false },
  { state: "Disable", disabled: true },
] as const;

const stateDecorator = (Story: React.ComponentType) => (
  <>
    <style>{demoStyles}</style>
    <Story />
  </>
);

function SwitchGrid({ layout }: { layout: "bare" | "label" | "label-desc" }) {
  return (
    <div
      className="grid items-start gap-4"
      style={{ gridTemplateColumns: "80px repeat(2, auto) 32px repeat(2, auto)" }}
    >
      {/* 列标题 */}
      <div />
      {(["sm", "md"] as const).map((s) => (
        <p key={`off-${s}`} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}
      <div />
      {(["sm", "md"] as const).map((s) => (
        <p key={`on-${s}`} className="text-muted-foreground text-center text-[10px]">
          {s}
        </p>
      ))}

      {/* 分组标题行 */}
      <div />
      <p className="text-muted-foreground col-span-2 text-center text-[10px] font-medium">
        Unchecked
      </p>
      <div />
      <p className="text-muted-foreground col-span-2 text-center text-[10px] font-medium">
        Checked
      </p>

      {/* 状态行 */}
      {STATES.map(({ state, disabled }) => {
        // exactOptionalPropertyTypes 下 label/description/className 不收显式 undefined，
        // 故用「省略」表达不提供，而非传 undefined
        const stateClassName =
          state === "Hover"
            ? "sigla-switch-hover"
            : state === "Focus"
              ? "sigla-switch-focus"
              : undefined;
        const displayProps = {
          ...(layout !== "bare" ? { label: "Label Text" } : {}),
          ...(layout === "label-desc" ? { description: "Description text." } : {}),
          ...(stateClassName ? { className: stateClassName } : {}),
        };
        return (
          <>
            <p key={`${state}-label`} className="text-muted-foreground self-center text-[10px]">
              {state}
            </p>
            {/* Unchecked: sm, md */}
            {(["sm", "md"] as const).map((size) => (
              <div key={`off-${state}-${size}`} className="flex justify-center">
                <Switch size={size} disabled={disabled} {...displayProps} />
              </div>
            ))}
            <div />
            {/* Checked: sm, md */}
            {(["sm", "md"] as const).map((size) => (
              <div key={`on-${state}-${size}`} className="flex justify-center">
                <Switch size={size} defaultChecked disabled={disabled} {...displayProps} />
              </div>
            ))}
          </>
        );
      })}
    </div>
  );
}

// --- Stories ---

export const SwitchOnly: Story = {
  name: "Switch Only",
  decorators: [stateDecorator],
  render: () => <SwitchGrid layout="bare" />,
  parameters: {
    docs: {
      source: {
        code: [
          'import { Switch } from "@sigla/uikit/ui/switch";',
          "",
          "// Unchecked",
          '<Switch size="sm" />',
          '<Switch size="md" />',
          "",
          "// Checked",
          '<Switch size="sm" defaultChecked />',
          '<Switch size="md" defaultChecked />',
          "",
          "// Disabled",
          '<Switch size="sm" disabled />',
          '<Switch size="md" disabled defaultChecked />',
        ].join("\n"),
      },
    },
  },
};

export const WithLabel: Story = {
  name: "With Label",
  decorators: [stateDecorator],
  render: () => <SwitchGrid layout="label" />,
  parameters: {
    docs: {
      source: {
        code: [
          'import { Switch } from "@sigla/uikit/ui/switch";',
          "",
          '<Switch size="sm" label="Label Text" />',
          '<Switch size="md" label="Label Text" defaultChecked />',
        ].join("\n"),
      },
    },
  },
};

export const WithLabelAndDescription: Story = {
  name: "With Label & Description",
  decorators: [stateDecorator],
  render: () => <SwitchGrid layout="label-desc" />,
  parameters: {
    docs: {
      source: {
        code: [
          'import { Switch } from "@sigla/uikit/ui/switch";',
          "",
          '<Switch size="sm" label="Label Text" description="Description text." />',
          '<Switch size="md" label="Label Text" description="Description text." defaultChecked />',
        ].join("\n"),
      },
    },
  },
};

export const Segmented: Story = {
  name: "Segmented (%/$)",
  render: () => (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-6">
        <div className="flex flex-col items-center gap-2">
          <p className="text-muted-foreground text-[10px]">Unchecked (%)</p>
          <Switch variant="segmented" options={["%", "$"]} />
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="text-muted-foreground text-[10px]">Checked ($)</p>
          <Switch variant="segmented" options={["%", "$"]} defaultChecked />
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="text-muted-foreground text-[10px]">Disabled</p>
          <Switch variant="segmented" options={["%", "$"]} disabled />
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="text-muted-foreground text-[10px]">Disabled Checked</p>
          <Switch variant="segmented" options={["%", "$"]} disabled defaultChecked />
        </div>
      </div>
    </div>
  ),
  parameters: {
    docs: {
      source: {
        code: [
          'import { Switch } from "@sigla/uikit/ui/switch";',
          "",
          "// % selected (unchecked)",
          '<Switch variant="segmented" options={["%", "$"]} />',
          "",
          "// $ selected (checked)",
          '<Switch variant="segmented" options={["%", "$"]} defaultChecked />',
        ].join("\n"),
      },
    },
  },
};
