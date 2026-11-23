import { useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import type {
  OutcomeCard,
  OutcomeCardRow,
  OutcomeCardRowDot,
  OutcomeIconIdentity,
} from "@sigla/outcome";
import { outcomeIconFallbackPaletteIndex } from "@sigla/outcome/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";

import { useLocalizedPath } from "@/platform/routing/useLocalizedPath";

import { ROW_PALETTE_DOT_COLORS } from "./outcomeCardPalette";
import {
  chanceText,
  multiplierText,
  remainingMs,
  settlementCountdownText,
  volumeText,
} from "./outcomesPageViewModel";

interface OutcomeBrowseCardProps {
  readonly card: OutcomeCard;
  readonly onOpenOutcome: (slug: string) => void;
  /** 落点 path 构造；默认 `/trade/<slug>`（宽屏）。窄 feed 改落 `/outcomes/<slug>`（SIGLA-1361）。 */
  readonly buildHref?: (slug: string) => string;
  /** 窄 feed 顶部的分类小标签（对齐官方）；宽屏网格靠分组标题，不传。 */
  readonly categoryLabel?: string;
  /** 当前时刻（epoch ms）：有 `settlesAt` 时 footer 画结算倒计时；缺省不画。 */
  readonly now?: number;
}

const defaultBuildHref = (slug: string): string => `/trade/${slug}`;

interface OpenOutcomeClick {
  readonly button: number;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly preventDefault: () => void;
}

/**
 * 卡上的链接（标题 / 概率按钮）走 SPA 导航；带修饰键或非主键点击交还浏览器原生行为
 * （新标签 / 新窗口打开 href）。
 */
function openOutcomeInApp(
  event: OpenOutcomeClick,
  slug: string,
  onOpenOutcome: (slug: string) => void,
): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  onOpenOutcome(slug);
}

/** 概率按钮描边色（对齐官方）：side 0 / 多结果行走 long，二元 side 1 走 short。 */
const SIDE_BUTTON_CLASS: Record<OutcomeCardRow["binarySide"], string> = {
  0: "border-long/60 text-long hover:bg-long/12 hover:text-long",
  1: "border-short/60 text-short hover:bg-short/12 hover:text-short",
};

/**
 * 卡片图标 / 行圆点的色值（SIGLA-1357，官方实测色值，十六进制逐一比色，不走主题语义色）。
 * 「选第几号色」由内核算（`outcomeIconFallbackPaletteIndex` / `OutcomeCardRowDot`），本壳只映射色值。
 */
const ICON_HASH_PALETTE = ["#106EB4", "#3E328D", "#DF925A", "#BC669E"] as const;
const ROW_SIDE_DOT_COLOR: Record<OutcomeCardRow["binarySide"], string> = {
  0: "#106EB4",
  1: "#BC669E",
};

function outcomeIconImageCandidate(
  icon: OutcomeIconIdentity | undefined,
): { readonly src: string; readonly alt: string } | undefined {
  if (icon?.kind === "crypto") {
    return {
      src: `https://app.hyperliquid.xyz/coins/${encodeURIComponent(icon.symbol)}.svg`,
      alt: icon.symbol,
    };
  }
  if (icon?.kind === "category") {
    const assetName = (icon.subCategory ?? icon.category).toLowerCase().replace(/[^a-z0-9-]/g, "");
    const label = icon.category === "economics" ? "Economics" : "Sports";
    return {
      src: `https://app.hyperliquid.xyz/coins/${assetName}_outcome.svg`,
      alt: `${label} outcome`,
    };
  }
  return undefined;
}

/**
 * 无资产图可用（或加载失败）时的兜底：按标的/身份哈希着色的实心圆，不再是灰色占位图标。
 * 导出供 `OutcomeDetailPage`（SIGLA-1361）复用同一套图标判据，不重开第二套。
 */
export function OutcomeIcon({ card }: { readonly card: OutcomeCard }): ReactElement {
  const [assetFailed, setAssetFailed] = useState(false);
  const asset = outcomeIconImageCandidate(card.icon);
  // 图标 / 分类图都判不出时的兜底实心圆色板序号（种子 = 内核 `hash` 身份，否则卡片聚合身份）。
  const paletteIndex = outcomeIconFallbackPaletteIndex(card);

  if (asset !== undefined && !assetFailed) {
    return (
      <img
        src={asset.src}
        alt={asset.alt}
        data-testid="outcome-card-icon"
        className="size-6 shrink-0 rounded-full object-contain"
        onError={() => setAssetFailed(true)}
      />
    );
  }

  return (
    <span
      data-outcome-icon-fallback
      data-testid="outcome-card-icon"
      className="size-6 shrink-0 rounded-full"
      style={{ backgroundColor: ICON_HASH_PALETTE[paletteIndex] }}
    />
  );
}

/** 行左侧头像：`side` / `palette` 给实心点色，`none` 渲空心圆框（对齐官方排名越界兜底）。 */
function rowDotColor(dot: OutcomeCardRowDot): string | undefined {
  if (dot.kind === "side") return ROW_SIDE_DOT_COLOR[dot.binarySide];
  if (dot.kind === "palette") return ROW_PALETTE_DOT_COLORS[dot.index];
  return undefined;
}

function RowDot({ dot }: { readonly dot: OutcomeCardRowDot }): ReactElement {
  const color = rowDotColor(dot);
  return (
    <span
      aria-hidden
      data-testid="outcome-card-row-dot"
      className="border-border flex size-6 shrink-0 items-center justify-center rounded-full border"
    >
      {color !== undefined && (
        <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
      )}
    </span>
  );
}

/**
 * 一行报价：标签 + 赔率倍数 + 概率按钮（对齐官方 `/outcomes` 卡片行）。
 * 概率按钮直达该行 slug 的交易页（slug 自带 side，交易页据此预选方向）。
 */
function QuoteRow({
  row,
  onOpenOutcome,
  buildHref,
}: {
  readonly row: OutcomeCardRow;
  readonly onOpenOutcome: (slug: string) => void;
  readonly buildHref: (slug: string) => string;
}): ReactElement {
  const localize = useLocalizedPath();
  const chance = chanceText(row.chance);
  return (
    <div data-testid="outcome-card-row" className="flex h-9 items-center gap-2">
      <RowDot dot={row.dot} />
      <span className="text-foreground text-label min-w-0 truncate font-bold">{row.label}</span>
      <span className="text-muted-foreground text-label shrink-0 tabular-nums">
        {multiplierText(row.multiplier)}
      </span>
      <Button
        asChild
        variant="outline"
        className={cn(
          "rounded-container text-label relative z-10 ml-auto h-9 w-16 shrink-0 bg-transparent px-0 tabular-nums",
          SIDE_BUTTON_CLASS[row.binarySide],
        )}
      >
        <a
          href={localize(buildHref(row.slug))}
          aria-label={`${row.label} ${chance}`}
          onClick={(event) => openOutcomeInApp(event, row.slug, onOpenOutcome)}
        >
          {chance}
        </a>
      </Button>
    </div>
  );
}

export function OutcomeBrowseCard({
  card,
  onOpenOutcome,
  buildHref = defaultBuildHref,
  categoryLabel,
  now,
}: OutcomeBrowseCardProps): ReactElement {
  const localize = useLocalizedPath();
  const firstRow = card.rows[0];
  // 展示口径与零成交隐藏判据同源：全部结果两侧合计，避免 side 0 无量时显示 $0 却仍在列表里（SIGLA-2175）。
  const volume = volumeText(card.selectorVolume24h);
  const outcomeCount = card.outcomeCount;
  const remaining = now === undefined ? null : remainingMs(card.settlesAt, now);
  // 到期只认 recurring 的 settlesAt；无该字段 / 已到期不画倒计时（设计规格 §2-6）。
  const countdown = remaining === null ? undefined : settlementCountdownText(remaining);
  // 窄 feed（categoryLabel 传值）维持原有自适应高度（SIGLA-1361 不动）；宽屏网格固定 241 对齐官方（SIGLA-1362）。
  const isWideGrid = categoryLabel === undefined;

  return (
    <article
      data-outcome-identity={card.identityKey}
      className={cn(
        "bg-card border-border rounded-container relative flex flex-col gap-3.5 border p-4",
        isWideGrid ? "h-[241px] overflow-hidden" : "min-h-[188px]",
        firstRow !== undefined && "cursor-pointer",
      )}
    >
      {categoryLabel !== undefined && (
        <span
          data-testid="outcome-card-category"
          className="text-muted-foreground text-caption leading-none font-medium"
        >
          {categoryLabel}
        </span>
      )}
      <div className="flex items-start gap-2.5">
        <OutcomeIcon card={card} />
        <h3
          className={cn(
            "text-label m-0 min-w-0 flex-1 pt-1 leading-[1.35] font-bold text-pretty",
            isWideGrid && "line-clamp-2",
          )}
        >
          {firstRow === undefined ? (
            <span className="text-foreground">{card.title}</span>
          ) : (
            <a
              href={localize(buildHref(firstRow.slug))}
              className="text-foreground hover:text-primary focus-visible:ring-ring rounded-control after:rounded-container outline-none after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-offset-2"
              onClick={(event) => openOutcomeInApp(event, firstRow.slug, onOpenOutcome)}
            >
              {card.title}
            </a>
          )}
        </h3>
        {/* venue 徽标：数据原文不译；协议 Recurring 无 venue 不占位（CONTEXT §Venue）。
            配色对齐官方实测（teal 文字 + 深青绿底，SIGLA-1357）：uikit `--info` 是本仓语义色里
            hue 最接近的信息类标签色，venue 是中性信息标签而非成败语义，映射到它而非新开专属 token。 */}
        {card.venue !== undefined && (
          <Badge data-testid="outcome-card-venue" color="blue" className="h-[22px] shrink-0 px-1.5">
            {card.venue}
          </Badge>
        )}
      </div>

      <div className={cn("flex flex-col gap-2", isWideGrid && "h-[136px] overflow-hidden")}>
        {card.rows.map((row) => (
          <QuoteRow key={row.coin} row={row} onOpenOutcome={onOpenOutcome} buildHref={buildHref} />
        ))}
      </div>

      <div
        data-testid="outcome-card-footer"
        className="border-border text-muted-foreground text-label mt-auto flex items-center justify-between gap-2 border-t pt-3"
      >
        <span className="flex min-w-0 items-center gap-2 tabular-nums">
          <span>
            <Trans>{volume} 24h Volume</Trans>
          </span>
          {countdown !== undefined && (
            <span data-testid="outcome-card-countdown" className="truncate">
              <Trans>Ends in {countdown}</Trans>
            </span>
          )}
        </span>
        {/* 多结果卡只列前 3 行，总数靠 footer 交代（官方 `Outcomes (N)`）；二元卡不显示。 */}
        {!card.isBinary && (
          <span className="tabular-nums">
            <Trans>Outcomes ({outcomeCount})</Trans>
          </span>
        )}
      </div>
    </article>
  );
}
