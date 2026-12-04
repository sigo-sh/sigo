import { spaceTileTone, type SpaceTileTone } from "@sigo/design-tokens";
import type * as React from "react";

import { cn } from "./lib/utils.ts";

// Four tones: green / cyan / pink / amber. Blue is reserved for "In progress" and is not used on tiles.
const TONE = {
  1: "bg-tile-1 text-fg-on-tile-1",
  2: "bg-tile-2 text-fg-on-tile-2",
  3: "bg-tile-3 text-fg-on-tile-3",
  4: "bg-tile-4 text-fg-on-tile-4",
} satisfies Record<SpaceTileTone, string>;

interface SpaceTileProps extends Omit<React.ComponentProps<"span">, "children"> {
  name: string;
  tone?: SpaceTileTone;
}

/** Space initial tile: 18px with `mark` radius, purely decorative (name is shown in adjacent text). */
function SpaceTile({ name, tone = spaceTileTone(name), className, ...props }: SpaceTileProps) {
  const [initial = ""] = name.trim();
  return (
    <span
      data-slot="space-tile"
      data-tone={tone}
      aria-hidden="true"
      className={cn(
        "grid size-4.5 flex-none place-items-center rounded-tile text-caption leading-none font-semibold",
        TONE[tone],
        className,
      )}
      {...props}
    >
      {initial.toUpperCase()}
    </span>
  );
}

export { SpaceTile };
export type { SpaceTileProps };
