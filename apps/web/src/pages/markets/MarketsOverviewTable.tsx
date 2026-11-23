import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Star } from "lucide-react";

import {
  sortColumnOf,
  sortPresetForColumnClick,
  type MarketSelectorColumn,
  type MarketSelectorSortPreset,
} from "@sigla/market-selector";
import { useToggleCoinFavorite } from "@sigla/perps";
import { useToggleSpotFavorite } from "@sigla/spot";
import { cn, DataTable, DataTableSortButton, type DataTableColumn } from "@sigla/uikit";

import { DexBadge } from "@/pages/trade/DexBadge";
import { CoinAvatar } from "@/pages/trade/market-selector/cells";
import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "@/platform/asset-branding/identity";
import { tradeLink } from "@/platform/routing/appEntry";

import type { MarketsRow } from "./marketsRows";
import { MarketsSparkline } from "./MarketsSparkline";
import { TONE_TEXT_CLASS } from "./marketsTone";

const BADGE_CLASS = "text-muted-foreground bg-fill-2 shrink-0 rounded-control px-1.5 text-caption";

type Column = DataTableColumn<MarketsRow>;

interface MarketsOverviewTableProps {
  readonly rows: ReadonlyArray<MarketsRow>;
  readonly sparklines: ReadonlyMap<string, string>;
  readonly sortPreset: MarketSelectorSortPreset;
  /** 该视图提供的排序预设；混排视图没有 OI 排序，OI 表头就不可点。 */
  readonly sortPresets: ReadonlyArray<MarketSelectorSortPreset>;
  readonly onSortPreset: (preset: MarketSelectorSortPreset) => void;
}

function FavoriteToggle({ row }: { readonly row: MarketsRow }) {
  const { t } = useLingui();
  const togglePerp = useToggleCoinFavorite();
  const toggleSpot = useToggleSpotFavorite();
  const favorite = row.display.favorite;
  const onToggle = () => {
    if (favorite.kind === "perp") togglePerp(favorite.key);
    else if (favorite.kind === "spot") toggleSpot(favorite.key);
  };
  return (
    // eslint-disable-next-line no-restricted-syntax -- 行首收藏是 h-9×w-8 整格点击区、星标 14px。Button 图标档是 26/34 正方形，套上会改这一格宽高；不新造尺寸
    <button
      type="button"
      onClick={onToggle}
      aria-label={row.isFavorite ? t`Remove from favorites` : t`Add to favorites`}
      aria-pressed={row.isFavorite}
      data-testid={`markets-favorite-${row.display.target.key}`}
      className={cn(
        "relative z-1 flex h-9 w-8 items-center justify-center",
        // 收藏星金黄是通用惯例、无对应语义 token（ADR-0061 Tier2 豁免）
        // eslint-disable-next-line no-restricted-syntax -- 同上
        row.isFavorite ? "text-yellow-500" : "text-text-3 hover:text-muted-foreground",
      )}
    >
      <Star
        aria-hidden="true"
        className="size-3.5"
        fill={row.isFavorite ? "currentColor" : "none"}
      />
    </button>
  );
}

function MarketCell({ row }: { readonly row: MarketsRow }) {
  const { display } = row;
  const logo =
    display.asset.kind === "perp"
      ? currentPerpAssetLogoIdentity(display.asset.coin)
      : display.asset.kind === "spot"
        ? currentSpotAssetLogoIdentity(display.asset.tokenId)
        : undefined;
  const quoteSeparator = row.kind === "spot" ? "/" : "-";
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <AssetLogo
        identity={logo}
        size={26}
        fallback={<CoinAvatar coin={display.base} size={24} />}
      />
      <span className="truncate font-medium">{display.label}</span>
      {display.quote === undefined ? null : (
        <span className="text-muted-foreground shrink-0">{`${quoteSeparator}${display.quote}`}</span>
      )}
      {display.dex === undefined ? null : (
        <DexBadge dex={display.dex} testId={`markets-dex-${display.target.key}`} />
      )}
      {display.leverage === undefined ? null : (
        <span className={BADGE_CLASS}>{display.leverage}</span>
      )}
      {row.kind === "spot" ? (
        <span className={BADGE_CLASS}>
          <Trans>Spot</Trans>
        </span>
      ) : null}
    </span>
  );
}

function Cell({
  text,
  tone = "default",
}: {
  readonly text: string | undefined;
  readonly tone?: keyof typeof TONE_TEXT_CLASS | undefined;
}) {
  return (
    <span
      className={cn(
        "text-right font-mono",
        text === undefined ? "text-text-3" : TONE_TEXT_CLASS[tone],
      )}
    >
      {text ?? "—"}
    </span>
  );
}

export function MarketsOverviewTable({
  rows,
  sparklines,
  sortPreset,
  sortPresets,
  onSortPreset,
}: MarketsOverviewTableProps) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const activeColumn = sortColumnOf(sortPreset);
  const sortFor = (column: MarketSelectorColumn) => {
    const next = sortPresetForColumnClick(column, sortPreset);
    return next !== null && sortPresets.includes(next) ? () => onSortPreset(next) : undefined;
  };
  // 可排序列：本视图提供该排序预设才渲染按钮，否则是纯文字表头（混排视图没有 OI 排序）。
  const sortableColumn = (
    column: MarketSelectorColumn,
    label: string,
    cell: (row: MarketsRow) => ReactNode,
  ): Column => {
    const onSort = sortFor(column);
    return {
      id: column,
      header:
        onSort === undefined ? (
          label
        ) : (
          <DataTableSortButton
            data-column={column}
            direction={activeColumn === column ? "desc" : null}
            align="end"
            onClick={onSort}
          >
            {label}
          </DataTableSortButton>
        ),
      mobileHeader: label,
      numeric: true,
      cell,
    };
  };

  const columns: Column[] = [
    {
      id: "favorite",
      header: <span className="sr-only">{t`Favorite`}</span>,
      mobileHeader: "",
      className: "w-8 px-0!",
      cell: (row) => <FavoriteToggle row={row} />,
    },
    {
      id: "market",
      header: t`Market`,
      className: "w-[26%]",
      cell: (row) => (
        <Link
          {...tradeLink(locale, row.markets.locator)}
          className="after:absolute after:inset-0 after:content-['']"
        >
          <MarketCell row={row} />
        </Link>
      ),
    },
    {
      id: "lastPrice",
      header: t`Last price`,
      numeric: true,
      cell: (row) => <Cell text={row.display.cells.lastPrice?.text} />,
    },
    sortableColumn("change24h", t`24h change`, (row) => (
      <Cell text={row.markets.change?.text} tone={row.markets.change?.tone} />
    )),
    sortableColumn("volume24h", t`24h volume`, (row) => (
      <Cell text={row.display.cells.volume24h?.text} />
    )),
    sortableColumn("openInterest", t`Open interest`, (row) => (
      <Cell text={row.display.cells.openInterest?.text} tone="muted" />
    )),
    {
      id: "funding1h",
      header: t`Funding / 1h`,
      numeric: true,
      cell: (row) => <Cell text={row.markets.funding1h?.text} tone={row.markets.funding1h?.tone} />,
    },
    {
      id: "spark",
      header: t`7d`,
      numeric: true,
      cell: (row) => (
        <span className="flex justify-end">
          <MarketsSparkline
            points={sparklines.get(row.markets.sparkCoin)}
            className={cn("h-6 w-[72px]", TONE_TEXT_CLASS[row.markets.change?.tone ?? "muted"])}
          />
        </span>
      ),
    },
  ];

  return (
    // 出血到页边（Index 内容区自带 `--page-x`），首末列由 inset="page" 缩回；窄屏横滚而非卡片（走势线 / 多列对比）
    <div className="-mx-page-x">
      <DataTable
        data-testid="markets-table"
        aria-label={t`Markets`}
        inset="page"
        layout="table"
        className="min-w-[760px]"
        columns={columns}
        data={rows}
        getRowKey={(row) => row.key}
        getRowProps={(row) => ({ "data-testid": `markets-row-${row.display.target.key}` })}
        rowClassName="relative"
      />
    </div>
  );
}
