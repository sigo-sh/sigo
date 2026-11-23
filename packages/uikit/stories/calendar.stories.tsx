import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Calendar } from "../src/ui/calendar";

const meta: Meta<typeof Calendar> = {
  title: "BASE COMPONENTS/Calendar",
  component: Calendar,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Calendar>;

export const Default: Story = {
  render: function CalendarStory() {
    const [date, setDate] = useState<Date | undefined>(new Date());
    return (
      <Calendar mode="single" selected={date} onSelect={setDate} className="rounded-md border" />
    );
  },
};
