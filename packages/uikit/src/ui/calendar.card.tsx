import type { ComponentCard } from "../card";
import { Calendar } from "./calendar";

// 固定日期，卡片产物确定
const selected = new Date(2026, 10, 5);
const month = new Date(2026, 10, 1);

export const card: ComponentCard = {
  name: "Calendar",
  group: "Inputs",
  height: 380,
  render: () => (
    <div className="flex flex-wrap items-start gap-8">
      <Calendar mode="single" selected={selected} defaultMonth={month} />
      <Calendar
        mode="range"
        selected={{ from: new Date(2026, 10, 3), to: new Date(2026, 10, 12) }}
        defaultMonth={month}
      />
      <Calendar
        mode="single"
        selected={selected}
        defaultMonth={month}
        captionLayout="dropdown"
        disabled={{ before: new Date(2026, 10, 2) }}
      />
    </div>
  ),
};
