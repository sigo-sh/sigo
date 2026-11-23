/**
 * positionCellSelectors — 持仓表带符号数值单元格的展示选择器（纯函数，ui/services 模式）。
 *
 * 收编 PositionsView 各 cell 内联的「符号 + 着色 + 格式化」三件套：
 * - PnL：`±$abs (±roe%)`，负红正绿
 * - Funding：HL `cumFunding.*` 正值=已付 → UI 取负（付为负、收为正），零中性；
 *   单元格吃 `sinceOpen`，悬停明细吃 `allTime` / `sinceChange`，三者同一口径
 *
 * 只做展示坍缩（格式化留 UI 层的合规位置）；派生数值来自 MarginService / Position。
 */
import type BigNumber from "bignumber.js";

import { formatOfficialQuote, formatSignedPercent, withThousands } from "@sigla/shared-kernel";

import type { PositionMarginView } from "../margin/MarginService";

/**
 * 带符号数值的**跨壳**涨跌语义：涨（收）/ 跌（付）/ 中性（零）。
 *
 * 🔴 `className` 是 **web 壳专属 token**（Tailwind），不是领域数据——原生壳的
 * token 表另一套（如零值的 `text-muted-foreground` 在 mobile 根本不存在，
 * 照搬会静默无色）。跨壳消费方一律读 `tone`，各自映射本壳 token。
 */
export type SignedCellTone = "up" | "down" | "neutral";

export interface SignedCellDisplay {
  readonly text: string;
  /** web 壳 Tailwind class；**跨壳消费方请读 `tone`**。 */
  readonly className: string;
  readonly tone: SignedCellTone;
}

export interface PnlCellDisplay extends SignedCellDisplay {
  /** `(±roe%)` 尾注。 */
  readonly roeText: string;
}

/** PnL 单元格：`±$abs` + `(±roe%)`，负 → text-short、非负 → text-long。 */
export function pnlCellDisplay(view: PositionMarginView): PnlCellDisplay {
  const negative = view.unrealizedPnL.isNegative();
  return {
    tone: negative ? "down" : "up",
    text: `${negative ? "-" : "+"}$${formatOfficialQuote(view.unrealizedPnL.abs())}`,
    roeText: `(${withThousands(formatSignedPercent(view.returnOnEquity.times(100), 1))}%)`,
    className: negative ? "text-short" : "text-long",
  };
}

/**
 * Funding 单元格：HL `cumFunding` 原值（正=已付）≥ 0（已付或零）→ `-$abs`，< 0（已收）→ `$abs`，
 * 2dp、不给正值加 `+`。零印 `-$0.00` 是官方 `-0` 经 `toLocaleString` 的行为（SIGLA-1227，
 * 官方 bundle `y3`），显式按原值符号判，不靠 BigNumber `-0` 巧合；已付 0.004 → `-$0.00`、
 * 已收 0.004 → `$0.00`。色调：零中性、已付 down、已收 up（官方零也是白色）。
 */
export function fundingCellDisplay(cumFundingPaid: BigNumber): SignedCellDisplay {
  const received = cumFundingPaid.isNegative() && !cumFundingPaid.isZero();
  const tone: SignedCellTone = cumFundingPaid.isZero() ? "neutral" : received ? "up" : "down";
  return {
    text: `${received ? "" : "-"}$${formatOfficialQuote(cumFundingPaid.abs())}`,
    className:
      tone === "neutral" ? "text-muted-foreground" : tone === "down" ? "text-short" : "text-long",
    tone,
  };
}
