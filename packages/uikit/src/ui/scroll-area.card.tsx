import type { ComponentCard } from "../card";
import { ScrollArea, ScrollBar } from "./scroll-area";

const rows = Array.from({ length: 20 }, (_, i) => `Market ${i + 1}`);

export const card: ComponentCard = {
  name: "ScrollArea",
  group: "Display",
  height: 300,
  render: () => (
    <div className="flex flex-wrap gap-8">
      <ScrollArea className="rounded-container border-border h-56 w-56 border">
        <div className="p-3">
          {rows.map((r) => (
            <div key={r} className="type-body border-border border-b py-2 last:border-0">
              {r}
            </div>
          ))}
        </div>
      </ScrollArea>
      <ScrollArea className="rounded-container border-border w-72 border whitespace-nowrap">
        <div className="flex gap-3 p-3">
          {rows.map((r) => (
            <span key={r} className="type-body rounded-control bg-fill-2 px-3 py-2">
              {r}
            </span>
          ))}
        </div>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </div>
  ),
};
