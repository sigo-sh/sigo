import type { Meta, StoryObj } from "@storybook/react-vite";

import { Icon } from "../src/ui/icon";

const meta: Meta<typeof Icon> = {
  title: "BASE COMPONENTS/Icon",
  component: Icon,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Icon>;

const demoIcon = {
  id: "uikit-demo-icon",
  viewBox: "0 0 24 24",
};

const DemoSprite = () => (
  <svg className="hidden" aria-hidden="true">
    <symbol id={demoIcon.id} viewBox={demoIcon.viewBox}>
      <path
        d="M12 2.5 14.9 8.6 21.5 9.5 16.7 14.2 17.8 20.8 12 17.7 6.2 20.8 7.3 14.2 2.5 9.5 9.1 8.6 12 2.5Z"
        fill="currentColor"
      />
    </symbol>
  </svg>
);

export const Basic: Story = {
  render: () => (
    <div className="flex items-center gap-4 p-4">
      <DemoSprite />
      <Icon icon={demoIcon} className="text-primary size-4" />
      <Icon icon={demoIcon} className="text-success size-6" />
      <Icon icon={demoIcon} className="text-warning size-8" />
    </div>
  ),
};
