import { useState } from "react";
import type { DateRange } from "react-day-picker";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { subDays, subMonths } from "date-fns";

import { DatePicker, DateRangePicker, type ShortcutItem } from "../src/ui/date-picker";

const meta: Meta = {
  title: "BASE COMPONENTS/DatePicker",
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj;

const defaultShortcuts: ShortcutItem[] = [
  {
    label: "Today",
    value: { from: new Date(), to: new Date() },
  },
  {
    label: "Last 7 Days",
    value: { from: subDays(new Date(), 7), to: new Date() },
  },
  {
    label: "Last Month",
    value: { from: subMonths(new Date(), 1), to: new Date() },
  },
];

export const Single: Story = {
  render: function SingleStory() {
    const [date, setDate] = useState<Date | undefined>();
    return (
      <div className="w-[280px]">
        <DatePicker
          value={date}
          onChange={setDate}
          onClear={() => setDate(undefined)}
          placeholder="Select a date"
          displayFormat="yyyy/MM/dd"
        />
      </div>
    );
  },
};

export const SingleWithShortcuts: Story = {
  name: "Single with Shortcuts + Footer",
  render: function SingleWithShortcutsStory() {
    const [date, setDate] = useState<Date | undefined>();
    return (
      <div className="w-[280px]">
        <DatePicker
          value={date}
          onChange={setDate}
          onClear={() => setDate(undefined)}
          placeholder="Select a date"
          displayFormat="yyyy/MM/dd"
          shortcuts={defaultShortcuts}
          showFooter
        />
      </div>
    );
  },
};

export const SingleWithTime: Story = {
  name: "Single with Time",
  render: function SingleWithTimeStory() {
    const [date, setDate] = useState<Date | undefined>();
    return (
      <div className="w-[280px]">
        <DatePicker
          value={date}
          onChange={setDate}
          onClear={() => setDate(undefined)}
          placeholder="Select a date"
          displayFormat="yyyy/MM/dd HH:mm"
          shortcuts={defaultShortcuts}
          showFooter
          showTime
        />
      </div>
    );
  },
};

export const SingleDisabled: Story = {
  name: "Single Disabled",
  render: () => (
    <div className="w-[280px]">
      <DatePicker disabled placeholder="Disabled" />
    </div>
  ),
};

export const Range: Story = {
  render: function RangeStory() {
    const [range, setRange] = useState<DateRange | undefined>();
    return (
      <div className="w-[320px]">
        <DateRangePicker
          value={range}
          onChange={setRange}
          onClear={() => setRange(undefined)}
          placeholder="Select date range"
          shortcuts={defaultShortcuts}
        />
      </div>
    );
  },
};

export const RangeNoFooter: Story = {
  name: "Range without Footer",
  render: function RangeNoFooterStory() {
    const [range, setRange] = useState<DateRange | undefined>();
    return (
      <div className="w-[320px]">
        <DateRangePicker
          value={range}
          onChange={setRange}
          onClear={() => setRange(undefined)}
          placeholder="Select date range"
          showFooter={false}
        />
      </div>
    );
  },
};

export const RangeWithLimits: Story = {
  name: "Range with Min/Max",
  render: function RangeWithLimitsStory() {
    const [range, setRange] = useState<DateRange | undefined>();
    return (
      <div className="w-[320px]">
        <DateRangePicker
          value={range}
          onChange={setRange}
          onClear={() => setRange(undefined)}
          placeholder="Max today"
          maxDate={new Date()}
          shortcuts={defaultShortcuts}
        />
      </div>
    );
  },
};

export const ClearableRange: Story = {
  name: "Clearable Range",
  render: function ClearableRangeStory() {
    const [range, setRange] = useState<DateRange | undefined>({
      from: subDays(new Date(), 7),
      to: new Date(),
    });
    return (
      <div className="w-[320px]">
        <DateRangePicker
          value={range}
          onChange={setRange}
          clearable
          placeholder="Select date range"
          maxDate={new Date()}
          shortcuts={defaultShortcuts}
          triggerClassName="h-8 rounded-3xl bg-transparent px-4 text-xs font-medium"
        />
      </div>
    );
  },
};
