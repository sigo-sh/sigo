"use client";

import * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { useLocaleConfig } from "@sigla/uikit/ui/locale-provider";

type SideBadgeSide = "BUY" | "SELL" | "LONG" | "SHORT" | (string & {});

interface SideBadgeProps extends React.ComponentProps<"span"> {
  side?: SideBadgeSide;
  buyLabel?: React.ReactNode;
  sellLabel?: React.ReactNode;
}

function isBuySide(side?: SideBadgeSide) {
  return side === "LONG" || side === "BUY";
}

function SideBadge({ side, buyLabel, sellLabel, className, ...props }: SideBadgeProps) {
  const localeConfig = useLocaleConfig();

  let resolvedBuyLabel: React.ReactNode = "B";
  if (localeConfig?.sideBadge?.buyLabel !== undefined) {
    resolvedBuyLabel = localeConfig.sideBadge.buyLabel;
  }
  if (buyLabel !== undefined) {
    resolvedBuyLabel = buyLabel;
  }

  let resolvedSellLabel: React.ReactNode = "S";
  if (localeConfig?.sideBadge?.sellLabel !== undefined) {
    resolvedSellLabel = localeConfig.sideBadge.sellLabel;
  }
  if (sellLabel !== undefined) {
    resolvedSellLabel = sellLabel;
  }

  let sideClassName = "bg-short";
  let label = resolvedSellLabel;
  if (isBuySide(side)) {
    sideClassName = "bg-long";
    label = resolvedBuyLabel;
  }

  return (
    <span
      data-slot="side-badge"
      data-side={side}
      className={cn(
        "text-on-fill rounded-control text-caption inline-flex size-4 items-center justify-center text-center leading-4",
        sideClassName,
        className,
      )}
      {...props}
    >
      {label}
    </span>
  );
}

export { SideBadge };
export type { SideBadgeProps, SideBadgeSide };
