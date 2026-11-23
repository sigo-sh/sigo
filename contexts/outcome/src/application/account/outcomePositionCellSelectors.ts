/**
 * outcomePositionCellSelectors — Outcomes 持仓表 PNL (ROE %) 单元格展示坍缩（纯函数）。
 *
 * 镜像 perps `positionCellSelectors.pnlCellDisplay`（`±$abs (±roe%)`，负红正绿），但不借用其
 * `SignedCellTone` 跨 context 类型——outcome 持仓表当前只有 web 一个消费方（mobile 没有 outcome
 * 持仓列表，SIGLA-1447 Out of Scope），无需 perps 那份多壳 tone 抽象。
 *
 * 格式化留在这里（而非 OutcomesView 内联），对齐 CLAUDE.md「派生归读模型」：UI 只负责渲染。
 */
import type BigNumber from "bignumber.js";

import { formatOfficialQuote, formatSignedPercent, withThousands } from "@sigla/shared-kernel";

export interface OutcomePnlCellDisplay {
  /** `±$abs`，零值不带号（镜像父票 story 10：entryNtl=0 时 pnl 强制为 0）。 */
  readonly text: string;
  /** `(±roe%)`，1 位小数。 */
  readonly roeText: string;
  /** web 壳 Tailwind class；负 → `text-short`，非负 → `text-long`。 */
  readonly className: string;
}

/** pnl / roePercent 均已知（非 null）时才调用；缺值态由 OutcomesView 直接渲染 `--`。 */
export function outcomePnlCellDisplay(
  pnl: BigNumber,
  roePercent: BigNumber,
): OutcomePnlCellDisplay {
  const negative = pnl.isNegative();
  return {
    text: `${negative ? "-" : "+"}$${formatOfficialQuote(pnl.abs())}`,
    roeText: `(${withThousands(formatSignedPercent(roePercent, 1))}%)`,
    className: negative ? "text-short" : "text-long",
  };
}
