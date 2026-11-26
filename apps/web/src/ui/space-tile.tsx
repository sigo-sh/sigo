import type * as React from "react";

import { cn } from "./lib/utils.ts";

type SpaceTileTone = 1 | 2 | 3 | 4;

// 四色：绿 / 青 / 粉 / 琥珀。蓝只表示「进行中」，不进方块。
const TONE = {
  1: "bg-tile-1 text-tile-1-foreground",
  2: "bg-tile-2 text-tile-2-foreground",
  3: "bg-tile-3 text-tile-3-foreground",
  4: "bg-tile-4 text-tile-4-foreground",
} satisfies Record<SpaceTileTone, string>;

/** 按名字给默认色：同一个名字在各处、各次渲染都落到同一色。 */
function spaceTileTone(name: string): SpaceTileTone {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return ((hash % 4) + 1) as SpaceTileTone;
}

interface SpaceTileProps extends Omit<React.ComponentProps<"span">, "children"> {
  name: string;
  tone?: SpaceTileTone;
}

/** Space 首字母方块：18px、`mark` 圆角，纯装饰（名字由旁边的文字给出）。 */
function SpaceTile({ name, tone = spaceTileTone(name), className, ...props }: SpaceTileProps) {
  const [initial = ""] = name.trim();
  return (
    <span
      data-slot="space-tile"
      data-tone={tone}
      aria-hidden="true"
      className={cn(
        "grid size-4.5 flex-none place-items-center rounded-mark text-caption leading-none font-semibold",
        TONE[tone],
        className,
      )}
      {...props}
    >
      {initial.toUpperCase()}
    </span>
  );
}

export { SpaceTile, spaceTileTone };
export type { SpaceTileProps, SpaceTileTone };
