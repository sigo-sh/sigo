import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Pagination } from "../src/ui/pagination";

const meta: Meta<typeof Pagination> = {
  title: "BASE COMPONENTS/Pagination",
  component: Pagination,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="bg-background rounded-lg p-6">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof Pagination>;

function PaginationDemo({
  totalPages,
  defaultPage = 1,
}: {
  totalPages: number;
  defaultPage?: number;
}) {
  const [current, setCurrent] = useState(defaultPage);
  return <Pagination total={totalPages} current={current} onPageChange={setCurrent} />;
}

export const Default: Story = {
  render: () => <PaginationDemo totalPages={15} defaultPage={2} />,
};

export const MiddlePage: Story = {
  render: () => <PaginationDemo totalPages={15} defaultPage={8} />,
};

export const LastPage: Story = {
  render: () => <PaginationDemo totalPages={15} defaultPage={15} />,
};

export const FewPages: Story = {
  render: () => <PaginationDemo totalPages={3} defaultPage={1} />,
};

export const SinglePage: Story = {
  render: () => <PaginationDemo totalPages={1} defaultPage={1} />,
};
