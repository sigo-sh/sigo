import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import BigNumber from "bignumber.js";
import { ArrowDown } from "lucide-react";

import type { FundingComparisonRow, FundingComparisonTone } from "@sigla/perps";
import { fundingComparisonArbCell, fundingComparisonRateCell } from "@sigla/perps/shell";
import { formatSignedPercent, withThousands } from "@sigla/shared-kernel";
import { DataTable, type DataTableColumn } from "@sigla/uikit";

import { CoinAvatar } from "@/pages/trade/market-selector/cells";
import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import { currentPerpAssetLogoIdentity } from "@/platform/asset-branding/identity";
import { tradeLink } from "@/platform/routing/appEntry";

/** 费率三色按 8h 口径判定（官方色例原文）；`neutral` 在表里是次级灰，不是前景白。 */
const TONE_CLASS: Readonly<Record<FundingComparisonTone, string>> = {
  negative: "text-short",
  neutral: "text-muted-foreground",
  positive: "text-long",
};

const ARB_CLASS = {
  longHlShortVenue: "text-long",
  longVenueShortHl: "text-short",
  flat: "text-muted-foreground",
} as const;

function formatRate(value: BigNumber | undefined): string {
  if (value === undefined) return "—";
  return `${formatSignedPercent(value.multipliedBy(100), 4)}%`;
}

function formatOi(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- OI 官方页按整数展示（SIGLA-1368），四门固定 2 位小数都不符；镜像权威值仍用 HALF_UP（ADR-0132 决策 5 的方向语义），只是舍位精度是 0 而非门里的常量
  return `$${withThousands(value.toFixed(0, BigNumber.ROUND_HALF_UP))}`;
}

function RateCell({ hourly }: { readonly hourly: BigNumber | undefined }) {
  // 展示周期固定 8h（设计稿说明行：shown as 8h rates）。
  const { rate, tone } = fundingComparisonRateCell(hourly, "8hour");
  return (
    <span className={tone === undefined ? "text-text-3" : TONE_CLASS[tone]}>
      {formatRate(rate)}
    </span>
  );
}

function ArbCell({
  hlHourly,
  venueHourly,
  venue,
}: {
  readonly hlHourly: BigNumber | undefined;
  readonly venueHourly: BigNumber | undefined;
  readonly venue: "Binance" | "Bybit";
}) {
  const { t } = useLingui();
  const { arb, direction } = fundingComparisonArbCell(hlHourly, venueHourly, "8hour");
  const title =
    direction === "longHlShortVenue"
      ? venue === "Binance"
        ? t`Long coin on Hyperliquid and short on Binance.`
        : t`Long coin on Hyperliquid and short on Bybit.`
      : direction === "longVenueShortHl"
        ? venue === "Binance"
          ? t`Short coin on Hyperliquid and long on Binance.`
          : t`Short coin on Hyperliquid and long on Bybit.`
        : direction === "flat"
          ? venue === "Binance"
            ? t`No funding arbitrage opportunity between Hyperliquid and Binance.`
            : t`No funding arbitrage opportunity between Hyperliquid and Bybit.`
          : undefined;
  return (
    <span title={title} className={direction === undefined ? "text-text-3" : ARB_CLASS[direction]}>
      {formatRate(arb)}
    </span>
  );
}

type Column = DataTableColumn<FundingComparisonRow>;

export function MarketsFundingTable({
  rows,
}: {
  readonly rows: ReadonlyArray<FundingComparisonRow>;
}) {
  const { locale } = useParams({ from: "/$locale" });
  const { t } = useLingui();
  const columns: Column[] = [
    {
      id: "market",
      header: t`Market`,
      className: "w-[22%]",
      cell: (row) => (
        <Link
          {...tradeLink(locale, row.coin)}
          className="flex min-w-0 items-center gap-2.5 after:absolute after:inset-0 after:content-['']"
        >
          <AssetLogo
            identity={currentPerpAssetLogoIdentity(row.coin)}
            size={24}
            fallback={<CoinAvatar coin={row.coin} size={24} />}
          />
          <span className="truncate font-medium">{row.coin}</span>
        </Link>
      ),
    },
    {
      // 缺省排序 = HL OI 降序（官方页原文），表头只标出当前排序列
      id: "oi",
      header: (
        <span className="text-foreground inline-flex items-center justify-end gap-0.5">
          <Trans>Hyperliquid OI</Trans>
          <ArrowDown aria-hidden="true" className="size-3" />
        </span>
      ),
      mobileHeader: t`Hyperliquid OI`,
      numeric: true,
      cell: (row) => <span className="text-muted-foreground">{formatOi(row.oiUsd)}</span>,
    },
    {
      id: "hl",
      header: t`Hyperliquid`,
      numeric: true,
      cell: (row) => <RateCell hourly={row.hlHourlyRate} />,
    },
    {
      id: "binance",
      header: t`Binance`,
      numeric: true,
      cell: (row) => <RateCell hourly={row.binanceHourlyRate} />,
    },
    {
      id: "binanceArb",
      header: t`Binance − HL`,
      numeric: true,
      cell: (row) => (
        <ArbCell hlHourly={row.hlHourlyRate} venueHourly={row.binanceHourlyRate} venue="Binance" />
      ),
    },
    {
      id: "bybit",
      header: t`Bybit`,
      numeric: true,
      cell: (row) => <RateCell hourly={row.bybitHourlyRate} />,
    },
    {
      id: "bybitArb",
      header: t`Bybit − HL`,
      numeric: true,
      cell: (row) => (
        <ArbCell hlHourly={row.hlHourlyRate} venueHourly={row.bybitHourlyRate} venue="Bybit" />
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="text-muted-foreground text-label flex flex-wrap items-center gap-x-4 gap-y-1 leading-4">
        <span className="min-w-0 flex-1">
          <Trans>
            Funding rates across exchanges, shown as 8h rates. Arb = the other exchange minus
            Hyperliquid. — = not listed there.
          </Trans>
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="bg-short size-2 rounded-full" />
          <Trans>Below 0%</Trans>
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="bg-text-3 size-2 rounded-full" />
          <Trans>0–0.01%</Trans>
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="bg-long size-2 rounded-full" />
          <Trans>Above 0.01%</Trans>
        </span>
      </div>
      <div className="-mx-page-x">
        <DataTable
          data-testid="markets-funding-table"
          aria-label={t`Funding comparison`}
          inset="page"
          layout="table"
          className="min-w-[760px]"
          columns={columns}
          data={rows}
          rowClassName="relative"
          getRowKey={(row) => row.coin}
          getRowProps={(row) => ({ "data-testid": `markets-funding-row-${row.coin}` })}
        />
      </div>
    </div>
  );
}
