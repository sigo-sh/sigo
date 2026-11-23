import type { ComponentCard } from "../card";
import { AspectRatio } from "./aspect-ratio";

export const card: ComponentCard = {
  name: "AspectRatio",
  group: "Display",
  height: 260,
  render: () => (
    <div className="flex flex-wrap items-end gap-6">
      {[
        ["16 / 9", 16 / 9],
        ["4 / 3", 4 / 3],
        ["1 / 1", 1],
      ].map(([label, ratio]) => (
        <div key={String(label)} className="w-44">
          <AspectRatio ratio={Number(ratio)} className="rounded-container bg-fill-2">
            <div className="type-label text-muted-foreground flex size-full items-center justify-center">
              {label}
            </div>
          </AspectRatio>
        </div>
      ))}
    </div>
  ),
};
