import type { ReactElement } from "react";

import { cn } from "@sigla/uikit";

import { outcomeColorClass, outcomeTrayClass } from "../../outcomePalette";

/** 候选行首的色点——与概率图上该候选的线同色（图例得以成立）。 */
export function OutcomeDot({ paletteIndex }: { readonly paletteIndex: number }): ReactElement {
  return (
    <span
      className={cn("size-[7px] shrink-0 rounded-full", outcomeColorClass(paletteIndex))}
      aria-hidden="true"
    />
  );
}

/** 头条横幅候选行首的**色块托**（淡底方托 + 实心点，照稿 22×22 托 + 8 点）；同 paletteIndex 同色。 */
export function OutcomeSwatch({ paletteIndex }: { readonly paletteIndex: number }): ReactElement {
  return (
    <span
      className={cn(
        "rounded-control flex size-[22px] shrink-0 items-center justify-center",
        outcomeTrayClass(paletteIndex),
      )}
      aria-hidden="true"
    >
      <span className={cn("size-2 rounded-full", outcomeColorClass(paletteIndex))} />
    </span>
  );
}
