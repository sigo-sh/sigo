import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { cn } from "@sigla/uikit";

import { tradeLink } from "@/platform/routing/appEntry";

import type { Mover, MoverKind } from "./marketsModel";
import type { MarketsRow } from "./marketsRows";
import { MarketsSparkline } from "./MarketsSparkline";
import { TONE_TEXT_CLASS } from "./marketsTone";

const KIND_LABEL: Readonly<Record<MoverKind, MessageDescriptor>> = {
  volume: msg`Most traded`,
  gainers: msg`Top gainer`,
  losers: msg`Top loser`,
  openInterest: msg`Highest open interest`,
};

/** 卡上的主数值：成交额 / OI 取概览表同一格文本，涨跌幅取百分比。 */
function moverValue(kind: MoverKind, row: MarketsRow): string {
  switch (kind) {
    case "volume":
      return row.display.cells.volume24h?.text ?? "--";
    case "openInterest":
      return row.display.cells.openInterest?.text ?? "--";
    case "gainers":
    case "losers":
      return row.markets.change?.text ?? "--";
  }
}

export function MarketsMovers({
  movers,
  sparklines,
}: {
  readonly movers: ReadonlyArray<Mover<MarketsRow>>;
  readonly sparklines: ReadonlyMap<string, string>;
}) {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  if (movers.length === 0) return null;

  return (
    <section
      aria-label={i18n._(msg`Movers`)}
      data-testid="markets-movers"
      className="grid grid-cols-2 gap-2.5 lg:grid-cols-4"
    >
      {movers.map(({ kind, row }) => {
        const tone = TONE_TEXT_CLASS[row.markets.change?.tone ?? "muted"];
        return (
          <Link
            key={kind}
            {...tradeLink(locale, row.markets.locator)}
            className="hover:bg-fill-3 ring-border rounded-container flex flex-col gap-2 px-4 py-3.5 ring-1 ring-inset"
          >
            <span className="text-muted-foreground text-label">{i18n._(KIND_LABEL[kind])}</span>
            <span className="flex items-end gap-2.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{row.display.label}</span>
                <span className={cn("text-title font-mono leading-6 font-medium", tone)}>
                  {moverValue(kind, row)}
                </span>
              </span>
              <MarketsSparkline
                points={sparklines.get(row.markets.sparkCoin)}
                className={cn("shrink-0", tone)}
              />
            </span>
          </Link>
        );
      })}
    </section>
  );
}
