// Assets 列表与资产详情 sheet 共用的展示口径（SIGLA-1066）——纯格式化，不参与金融算术。
import type { PortfolioBalanceActivityRow } from "@sigla/portfolio";

import { trendTone } from "../../../platform/format/signedTone";
import type { SignedTone } from "../../../ui";

/** 无值占位（照稿 `—`）：无成本口径的 PNL、估不出值的估值、精度未到的数量。 */
export const NO_VALUE = "—";

/**
 * PNL 的 tone（`SignedText` / `Row` 的 tone 轴）：无值 `neutral`，否则按内核涨跌。
 * 遮罩（ADR-0137）归调用点：只遮真有值的格，遮值时去涨跌色（`SignedText` 的 `masked` / `Row` 传 `undefined`）。
 */
export function assetPnlTone(row: PortfolioBalanceActivityRow): SignedTone {
  return row.pnl === null ? "neutral" : trendTone(row.pnlTone);
}

/** tokenId 缩写 `0x{前4}…{后4}`（对齐 HL 官方 Balances「Contract」列）。 */
export function shortenTokenId(tokenId: string): string {
  return `${tokenId.slice(0, 6)}…${tokenId.slice(-4)}`;
}
