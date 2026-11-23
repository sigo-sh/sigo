/**
 * 首页山脊标签的 perp 报价投影 + 展示格式化（纯函数，无 React、无网络）。
 *
 * 🔴 **刻意不 import `@sigla/perps`**（那里有现成的 `Ticker` / `tickerFromAssetCtx`）：
 * perps 的 `.` 门是 barrel，会把 headless runtime 与 `HyperliquidTransport` 一起拖进
 * landing chunk —— 而「不引 WS」是本面的硬约束（spec #140 / ADR-0098 D9）。
 * 24h 涨跌的公式**逐字镜像** `contexts/perps/src/domain/entities/Ticker.ts` 的
 * `Ticker.dailyChange.ratio`：`(mark − prevDay) / prevDay`；这里的 `prevDay ≤ 0`
 * 仍按「视为无涨跌」投影，不冒充 Perp Ticker 的 `null` 未就绪语义。
 * 那份是判官，这份漂了就是 bug。
 *
 * 金融算术全程 BigNumber（硬规则）；只有 `format*` 出口才落到字符串。
 */
import BigNumber from "bignumber.js";

import { formatPercent, safeBN, withThousands } from "@sigla/shared-kernel";

/** 山脊上固定的四座峰（顺序 = 设计稿 PEAKS 下标，非按成交量动态取）。 */
export const TERRAIN_COINS = ["BTC", "ETH", "SOL", "HYPE"] as const;

/** HL `metaAndAssetCtxs` 的**最小结构**——只取本面用得到的字段，测试不必造整份 SDK 类型。 */
export interface QuoteUniverseEntry {
  readonly name: string;
}
export interface QuoteAssetCtx {
  readonly markPx: string;
  readonly prevDayPx: string;
}

export interface TerrainQuote {
  readonly coin: string;
  readonly markPx: BigNumber;
  /** 24h 涨跌**比率**（0.0241 = +2.41%），非百分数。 */
  readonly change24h: BigNumber;
}

/**
 * `universe` × `assetCtxs`（HL 保证同序同长）→ 山脊四条报价。
 *
 * **缺的 coin 直接不出行**，不补零、不占位——「真数据或省略」。
 * 输出顺序恒为 `TERRAIN_COINS` 的顺序，与上游返回顺序无关。
 */
export function projectTerrainQuotes(
  universe: readonly QuoteUniverseEntry[],
  assetCtxs: readonly QuoteAssetCtx[],
): TerrainQuote[] {
  const rows: TerrainQuote[] = [];
  for (const coin of TERRAIN_COINS) {
    const index = universe.findIndex((entry) => entry.name === coin);
    const ctx = index === -1 ? undefined : assetCtxs[index];
    if (!ctx) continue;
    const markPx = safeBN(ctx.markPx);
    const prevDayPx = safeBN(ctx.prevDayPx);
    if (markPx.lte(0)) continue;
    rows.push({
      coin,
      markPx,
      change24h: prevDayPx.lte(0) ? new BigNumber(0) : markPx.minus(prevDayPx).dividedBy(prevDayPx),
    });
  }
  return rows;
}

/**
 * 价格展示：千分位 + **按量级分档小数**（设计稿标签无货币符号）。
 *   ≥ 10000 → 0 位（`80,450`）· ≥ 1000 → 1 位（`2,449.3`）· ≥ 1 → 2 位（`96.17`）· 其余 → 4 位（`0.0431`）
 * 分档只为标签一眼可读，属**格式化**，留在 UI 层。
 */
export function formatTerrainPrice(markPx: BigNumber): string {
  const decimals = markPx.gte(10_000) ? 0 : markPx.gte(1000) ? 1 : markPx.gte(1) ? 2 : 4;
  return withThousands(markPx.toFixed(decimals));
}

/**
 * 展示精度下的涨跌百分数。**符号与着色都必须从这里出**——从原值判符号会得到
 * `+0.00%`（值 > 0 但四舍五入后是零）这种自相矛盾的印法。
 */
function roundedPercent(change24h: BigNumber): BigNumber {
  return change24h.multipliedBy(100).decimalPlaces(2);
}

/** 24h 涨跌展示：带符号两位百分数（`+2.41%` / `-0.83%` / `0.00%`）。 */
export function formatTerrainChange(change24h: BigNumber): string {
  const percent = roundedPercent(change24h);
  const sign = percent.gt(0) ? "+" : "";
  return `${sign}${withThousands(formatPercent(percent, 2))}%`;
}

/**
 * 涨跌着色口径。**零单独一档**（不并进 down）：平盘用中性色，硬塞成跌是在编方向。
 * 注意判据是**格式化后的两位**——`+0.001%` 印出来是 `0.00%` 却染成绿色会是明显的自相矛盾。
 */
export type TerrainChangeTone = "up" | "down" | "flat";
export function terrainChangeTone(change24h: BigNumber): TerrainChangeTone {
  const rounded = roundedPercent(change24h);
  if (rounded.gt(0)) return "up";
  if (rounded.lt(0)) return "down";
  return "flat";
}
