import type { ComponentCard } from "../card";
import { ListRow, ListRowGroup } from "./list-row";

const ROWS = [
  ["Momentum scout", "Watches BTC 4h breakouts", "Routine", "2m ago"],
  ["Funding harvester", "Rotates into top funding", "Paused", "1h ago"],
  ["iPhone 17 Pro", "Signed in · Sigla App", "This device", "Now"],
  ["MacBook Air", "Desktop · macOS", "Desktop", "3d ago"],
] as const;

export const card: ComponentCard = {
  name: "ListRow",
  group: "Patterns",
  height: 300,
  render: () => (
    <div className="max-w-md">
      <ListRowGroup>
        {ROWS.map(([title, description, chip, meta], i) => (
          <ListRow
            key={title}
            title={title}
            description={description}
            selected={i === 0}
            leading={<span className="bg-fill size-7 rounded-full" />}
            trailing={
              <>
                <span className="type-caption rounded-control bg-fill-2 text-muted-foreground px-1">
                  {chip}
                </span>
                <span className="w-12 text-right">{meta}</span>
              </>
            }
          />
        ))}
      </ListRowGroup>
    </div>
  ),
};
