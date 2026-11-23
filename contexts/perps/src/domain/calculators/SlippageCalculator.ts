/**
 * SlippageCalculator —— 市价单**预估滑点**（下单区 `Slippage Est` 那个数）。
 *
 * 口径（对齐官方前端，`app.hyperliquid-testnet.xyz` Order 摘要 `Est: …` 反解，SIGLA-1099）：
 * `est = |可见部分加权均价 / mid − 1| × (size / 可见部分成交量)`，**基准是 mid（非 mark）**，
 * buy 吃 asks、sell 吃 bids。
 * - 深度足够：系数 = 1，即吃档均价对 mid 的偏离。实测（2026-08-17 ETH-USDC）3 ETH buy →
 *   均价 1898.98 / mid 1898.6 = 0.0200%，页面同印 `Est: 0.0200%`；0.05 ETH 恰为半个价差 0.0053%。
 * - 吃穿可见深度：按可见部分滑点**线性外推**，不封顶（官方 999999 SOL 印 `7,234.4880%`）。
 *   l2Book 快照每侧至多 20 档（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 *   「L2 book snapshot」），中等大单就会吃穿；外推值随 size 放大，比可见部分滑点更悲观，不是乐观假象。
 *
 * size 非正 / mid 非正 / 可见成交量 < 1e-6（空盘口 / 档位全脏）→ null，UI 印空态。
 * 全程 BigNumber（滑点是比率，不豁免金融算术硬规则）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

/** 可见成交量低于此值视同吃不到（官方前端同阈值，印 N/A；我方 null → 空态）。 */
const MIN_FILLED = new BigNumber("1e-6");

/** 盘口单档（px/sz 字符串，对齐 l2Book 解码产物 `RawLevel`）。 */
export interface SlippageBookLevel {
  readonly px: string;
  readonly sz: string;
}

/**
 * 按 `levels` 给定顺序（buy=asks 由低到高 / sell=bids 由高到低）吃档，吃满 `target` 即止；
 * 吃不满时 `filled < target`。脏档（safeBN 把非数折成 0）按非正跳过。
 */
function walkBook(
  levels: ReadonlyArray<SlippageBookLevel>,
  target: BigNumber,
): { readonly notional: BigNumber; readonly filled: BigNumber } {
  let remaining = target;
  let notional = new BigNumber(0);
  let filled = new BigNumber(0);

  for (const level of levels) {
    const px = safeBN(level.px);
    const sz = safeBN(level.sz);
    if (px.lte(0) || sz.lte(0)) continue;

    const take = BigNumber.min(sz, remaining);
    notional = notional.plus(px.multipliedBy(take));
    filled = filled.plus(take);
    remaining = remaining.minus(take);
    if (remaining.lte(0)) break;
  }

  return { notional, filled };
}

/**
 * 预估滑点比率（0.0002 = 0.02%）：可见部分吃档均价对 mid 的偏离绝对值 × `size / filled`
 * （深度够时系数为 1，吃穿时线性外推，见文件头）。
 * size / mid 非正（含非数，safeBN 折 0）、可见成交量 < 1e-6（空盘口 / 档位全脏） → null（UI 印空态，不填 0）。
 */
export function estimateSlippageRatio(params: {
  readonly levels: ReadonlyArray<SlippageBookLevel>;
  readonly size: Numeric;
  readonly mid: Numeric;
}): BigNumber | null {
  const mid = safeBN(params.mid);
  if (mid.lte(0)) return null;
  const size = safeBN(params.size);
  if (size.lte(0)) return null;

  const { notional, filled } = walkBook(params.levels, size);
  if (filled.lt(MIN_FILLED)) return null;

  const avg = notional.dividedBy(filled);
  return avg.minus(mid).dividedBy(mid).abs().multipliedBy(size).dividedBy(filled);
}
