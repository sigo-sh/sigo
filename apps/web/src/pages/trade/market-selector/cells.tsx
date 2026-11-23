/**
 * SymbolSelector 行单元格集合。
 *
 * 支持 perp、spot、outcome 三种市场行；只渲染适配器（selectorRows）已完成的展示语义。
 */
import { Trans, useLingui } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { AssetLogo } from "../../../platform/asset-branding/AssetLogo";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "../../../platform/asset-branding/identity";
import { DexBadge } from "../DexBadge";
import type { SelectorCell, SelectorRow } from "./selectorRows";

// 8 色桶，hash 派生——新 coin 自动分配
const AVATAR_COLORS = [
  "#F97316",
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
  "#EF4444",
];

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}

// 首字母兜底头像只有两档：行情条 28 / 选择器行 24（jojo 稿），字统一 12px / 400
const AVATAR_SIZE_CLASS = { 24: "size-6", 28: "size-7" } as const;

export function CoinAvatar({
  coin,
  size = 24,
}: {
  readonly coin: string;
  readonly size?: keyof typeof AVATAR_SIZE_CLASS;
}) {
  const bg = AVATAR_COLORS[hashStr(coin) % AVATAR_COLORS.length];
  const raw = coin.startsWith("k") ? coin.slice(1) : coin;
  const initials = raw.slice(0, 2).toUpperCase();
  return (
    <div
      aria-hidden="true"
      style={{ background: bg }}
      className={cn(
        "text-label flex shrink-0 items-center justify-center rounded-full font-normal text-white",
        AVATAR_SIZE_CLASS[size],
      )}
    >
      {initials}
    </div>
  );
}

function FavoriteIcon({ active }: { readonly active: boolean }) {
  // eslint-disable-next-line no-restricted-syntax -- 收藏星金黄是通用惯例、无对应语义 token（ADR-0061 Tier2 豁免）
  const tint = active ? "text-yellow-500" : "text-muted-foreground hover:text-muted-foreground";
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      className={tint}
    >
      <path d="M7 1.5l1.732 3.508 3.872.563-2.802 2.731.662 3.857L7 10.336 3.536 12.16l.662-3.857L1.396 5.57l3.872-.563L7 1.5z" />
    </svg>
  );
}

/** HL hyperps 官方说明（Pre-launch 风险文案的出处，spec §3）。 */
const HYPERPS_DOC_URL = "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/hyperps";

function stopRowSelect(event: React.SyntheticEvent) {
  event.stopPropagation();
}

const BADGE_CLASS = "text-label shrink-0 rounded-control px-1.5 py-0.5 leading-none";

export function SymbolInfoCell({
  row,
  showsKindBadge,
  onToggleFavorite,
}: {
  readonly row: SelectorRow;
  /** 混排视图（All / Favorites / 搜索）才标市场类型，类别 tab 内不重复标（spec §3）。 */
  readonly showsKindBadge: boolean;
  readonly onToggleFavorite: (e: React.MouseEvent) => void;
}) {
  const { t } = useLingui();
  const { display } = row;
  const coin = display.base;
  const logoIdentity =
    display.asset.kind === "perp"
      ? currentPerpAssetLogoIdentity(display.asset.coin)
      : display.asset.kind === "spot"
        ? currentSpotAssetLogoIdentity(display.asset.tokenId)
        : undefined;
  const kindBadge =
    !showsKindBadge || row.kind === "perp"
      ? null
      : row.kind === "spot"
        ? t`Spot`
        : t({ message: "Outcome", context: "market-kind" });
  const dex = display.dex;

  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* eslint-disable-next-line no-restricted-syntax -- 16px 收藏星。Button 最小图标档 icon-sm 是 26px，套上会撑破选择器行高；不新造 icon-xs */}
      <button
        type="button"
        onClick={onToggleFavorite}
        aria-label={row.isFavorite ? t`Remove from favorites` : t`Add to favorites`}
        className="flex size-4 shrink-0 items-center justify-center"
        data-testid={`symbol-favorite-${display.target.key}`}
      >
        <FavoriteIcon active={row.isFavorite} />
      </button>
      <AssetLogo
        identity={logoIdentity}
        size={24}
        fallback={<CoinAvatar coin={coin} size={24} />}
      />
      <span className="text-foreground text-label min-w-0 truncate font-normal">
        {display.label}
        {display.quote ? (
          <span className="text-muted-foreground text-label ml-1 font-normal">{display.quote}</span>
        ) : null}
      </span>
      {display.leverage !== undefined ? (
        <span
          className={cn(BADGE_CLASS, "text-muted-foreground bg-fill")}
          data-testid={`symbol-leverage-${display.target.key}`}
        >
          {display.leverage}
        </span>
      ) : null}
      {dex !== undefined ? (
        <DexBadge dex={dex} testId={`symbol-dex-${display.target.key}`} />
      ) : null}
      {row.kind === "perp" && row.isPreLaunch ? (
        <Tooltip
          side="top"
          content={
            // 文案按 HL hyperps 官方说明转述（HYPERPS_DOC_URL），不自拟机制。
            <span className="flex flex-col gap-1">
              <span>
                <Trans>
                  Pre-launch markets are Hyperliquid-only perps (hyperps) with no underlying spot or
                  index oracle. The oracle price is an 8-hour EMA of the market&apos;s own mark
                  price, so funding can strongly push against recent price moves. They convert to
                  standard perps shortly after the asset lists on major spot exchanges.
                </Trans>
              </span>
              <a
                href={HYPERPS_DOC_URL}
                target="_blank"
                rel="noreferrer"
                className="underline"
                onClick={stopRowSelect}
              >
                <Trans>Read the Hyperliquid hyperps docs</Trans>
              </a>
            </span>
          }
        >
          <span
            className={cn(BADGE_CLASS, "bg-warning/20 text-warning cursor-help font-medium")}
            data-testid={`symbol-prelaunch-${display.target.key}`}
          >
            <Trans>Pre-launch</Trans>
          </span>
        </Tooltip>
      ) : null}
      {display.venue !== undefined ? (
        <span
          className={cn(BADGE_CLASS, "text-muted-foreground bg-fill")}
          data-testid={`symbol-badge-${display.target.key}`}
        >
          {display.venue}
        </span>
      ) : null}
      {kindBadge !== null ? (
        <span
          className={cn(BADGE_CLASS, "text-muted-foreground bg-fill uppercase")}
          data-testid={`symbol-kind-${display.target.key}`}
        >
          {kindBadge}
        </span>
      ) : null}
    </div>
  );
}

export function MarketMetricCell({ value }: { readonly value: SelectorCell | null }) {
  if (value === null) return <MissingValue />;
  const tone =
    value.tone === "positive"
      ? "text-long"
      : value.tone === "negative"
        ? "text-short"
        : value.tone === "muted"
          ? "text-muted-foreground"
          : "text-foreground";
  return <span className={cn("tabular-nums", tone)}>{value.text}</span>;
}

function MissingValue() {
  return <span className="text-muted-foreground">{"--"}</span>;
}
