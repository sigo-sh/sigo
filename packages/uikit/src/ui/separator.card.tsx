import type { ComponentCard } from "../card";
import { Separator } from "./separator";

export const card: ComponentCard = {
  name: "Separator",
  group: "Display",
  height: 170,
  render: () => (
    <div className="max-w-sm">
      <div className="type-body-lg font-medium">Sigla</div>
      <div className="type-label text-muted-foreground">Personal trading agent</div>
      <Separator className="my-4" />
      <div className="type-body flex h-5 items-center gap-4">
        <span>Perps</span>
        <Separator orientation="vertical" />
        <span>Spot</span>
        <Separator orientation="vertical" />
        <span>Earn</span>
      </div>
    </div>
  ),
};
