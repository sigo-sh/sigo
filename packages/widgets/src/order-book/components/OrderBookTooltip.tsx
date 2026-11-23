/**
 * OrderBookTooltip —— hover 累计深度预览浮层。
 *
 * portal 到 `document.body`（逆 widget 根 `overflow-hidden` 裁剪），用 hover 行的视口 rect
 * 定位到盘口左侧、竖向对齐该行；左侧空间不够时翻到右侧。
 * 四数：距权威 mid / 均价 VWAP / 累计总量(base) / 累计总额(quote)。
 * 金融派生均来自 model 层，UI 只格式化；未启用 mid 语义的市场保持原三行。
 */
import type { JSX, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Trans } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { formatPercent, withThousands } from "@sigla/shared-kernel";

import { levelAvgPrice, type ProjectedOrderBookLevel } from "../model/OrderBookDepthProjection";
import type { MarketConfig } from "../types";

const GAP = 8;
/** 翻转判定用的估算宽度：行左缘离视口左边不足此值时，tooltip 改弹右侧 */
const ESTIMATED_WIDTH = 180;

export interface OrderBookTooltipProps {
  readonly market: MarketConfig;
  readonly level: ProjectedOrderBookLevel;
  readonly distanceFromMid?: BigNumber | null | undefined;
  readonly rect: { top: number; left: number; right: number };
}

export function OrderBookTooltip({
  market,
  level,
  distanceFromMid,
  rect,
}: OrderBookTooltipProps): JSX.Element {
  const avgPrice = levelAvgPrice(level);
  // HIP-3 抵押币符号解析不到（SIGLA-595）→ 不渲染 quote 总量行，宁可缺行也不臆造 USDC。
  const supportsQuoteUnit = market.supportsQuoteUnit !== false;
  const flipRight = rect.left < ESTIMATED_WIDTH + GAP;
  // 默认弹左侧：用 right 锚定行左缘（无需测宽）；空间不足翻右侧用 left 锚定行右缘
  const position = flipRight
    ? { left: rect.right + GAP }
    : { right: window.innerWidth - rect.left + GAP };

  return createPortal(
    <div
      role="tooltip"
      data-testid="order-book-hover-tooltip"
      style={{ position: "fixed", top: rect.top, ...position }}
      className="bg-popover text-popover-foreground border-overlay-ring shadow-overlay rounded-container text-label pointer-events-none z-(--z-tooltip) flex min-w-[160px] flex-col gap-1 border px-3 py-2"
    >
      {distanceFromMid !== undefined && (
        <Line
          label={<Trans>Distance from Mid</Trans>}
          value={
            distanceFromMid === null ? "—" : `${withThousands(formatPercent(distanceFromMid, 4))}%`
          }
        />
      )}
      <Line
        label={<Trans>Average Price</Trans>}
        value={market.formatOfficialPrice(avgPrice.toFixed())}
      />
      <Line
        label={<Trans>Total ({market.baseUnitLabel ?? market.baseCoin})</Trans>}
        value={market.formatSize(level.total)}
      />
      {supportsQuoteUnit && (
        <Line
          label={<Trans>Total ({market.quoteCoin})</Trans>}
          value={market.formatOrderBookQuoteValue(new BigNumber(level.totalQuote))}
        />
      )}
    </div>,
    document.body,
  );
}

function Line({ label, value }: { label: ReactNode; value: string }): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground font-mono tabular-nums">{value}</span>
    </div>
  );
}
