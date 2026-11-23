/**
 * TpslCalculator —— 下单区止盈止损「触发价 ⇄ gain/loss」双向换算（纯函数）。
 *
 * 镜像 HL 下单面板 TP/SL 行为（设计稿 Hyperliquid Terminal 源码逐式对齐）：
 *   entry          = 限价类取限价、否则取标记价（caller 决定后传入）
 *   move           = isLong ? (price − entry) : (entry − price)   // 顺持仓方向为正
 *   signed         = kind==='tp' ? move : −move                    // 止损翻号：止盈正=赚、止损正=亏
 *   gain/loss «%»  = signed / entry × leverage × 100               // ROE%（价格变动% × 杠杆）
 *   gain/loss «$»  = signed × sizeAsset                            // 绝对 USD PnL（按 base 数量）
 * 逆向：
 *   move «%»       = amount / 100 / leverage × entry
 *   move «$»       = sizeAsset>0 ? amount / sizeAsset : 0
 *   price          = isLong ? entry + signedMove : entry − signedMove
 *
 * 设计要点：
 * - gain/loss 的 «%» 是 ROE（含杠杆放大），非裸价格变动%——HL 非典型点，勿凭 CEX 直觉。
 * - entry ≤ 0 / leverage ≤ 0 等无意义入参 → 返回 NaN，由 UI 留空（不臆造数值）。
 * - 全程 BigNumber；NaN/空串守卫等价「无效」。
 */
import BigNumber from "bignumber.js";

import type { Numeric } from "@sigla/shared-kernel";

import type { OrderSide, TpslAmountUnit } from "../value-objects/orderDraftTypes";

export type TpslKind = "tp" | "sl";

export interface TpslConvContext {
  readonly kind: TpslKind;
  readonly side: OrderSide;
  /** 入场参考价（限价类=限价、市价类=标记价）。 */
  readonly entry: Numeric;
  readonly leverage: Numeric;
  /** base coin 数量；仅 «$» 单位需要，缺失/0 时 «$» 换算退化为 0。 */
  readonly sizeAsset: Numeric;
  readonly unit: TpslAmountUnit;
}

/** NaN / 空串守卫——非数字串等价 NaN（由 caller 判 isFinite 决定留空）。 */
function bn(v: Numeric): BigNumber {
  if (BigNumber.isBigNumber(v)) return v;
  return new BigNumber(v === "" ? NaN : v);
}

/**
 * 键入串接纳谓词（逐键）：gain/loss 允许前导负号（反向意图：TP 在入场之下 / SL 在入场之上）；
 * «%» 小数位 ≤ 2、«$» 只收整数——与回填口径 `fmtAmount` 同源。
 * 中间态 `""` / `-` / `-.` / `5.`(%) 放行；非前导 `-`、`$` 下的 `.` 拒收。
 */
export function acceptsTpslAmountInput(raw: string, unit: TpslAmountUnit): boolean {
  return unit === "%" ? /^-?\d*\.?\d{0,2}$/.test(raw) : /^-?\d*$/.test(raw);
}

/** kind 对 move 的符号：止盈顺向、止损反向。 */
function kindSign(kind: TpslKind): number {
  return kind === "tp" ? 1 : -1;
}

/**
 * 触发价 → gain/loss 金额（ROE% 或 USD PnL）。
 * 入参无效（entry≤0 / NaN，«%» 下 leverage≤0）→ 返回 NaN。
 */
export function triggerPriceToAmount(triggerPrice: Numeric, ctx: TpslConvContext): BigNumber {
  const px = bn(triggerPrice);
  const entry = bn(ctx.entry);
  if (!px.isFinite() || !entry.isFinite() || entry.lte(0)) return new BigNumber(NaN);

  const isLong = ctx.side === "buy";
  const move = isLong ? px.minus(entry) : entry.minus(px);
  const signed = move.times(kindSign(ctx.kind));

  if (ctx.unit === "%") {
    const lev = bn(ctx.leverage);
    if (!lev.isFinite() || lev.lte(0)) return new BigNumber(NaN);
    return signed.div(entry).times(lev).times(100);
  }
  // «$» 是绝对 USD PnL = 价格变动 × 仓位数量；无数量则算不出金额 → NaN（UI 留空 + 提示先填数量）。
  const size = bn(ctx.sizeAsset);
  if (!size.isFinite() || size.lte(0)) return new BigNumber(NaN);
  return signed.times(size);
}

/**
 * gain/loss 金额 → 触发价。
 * «%»：amount/100/leverage×entry 反推价格变动。
 * «$»：amount/sizeAsset 反推价格变动（sizeAsset≤0 时变动为 0 → 价格=entry）。
 * 入参无效 → 返回 NaN。
 */
export function amountToTriggerPrice(amount: Numeric, ctx: TpslConvContext): BigNumber {
  const amt = bn(amount);
  const entry = bn(ctx.entry);
  if (!amt.isFinite() || !entry.isFinite() || entry.lte(0)) return new BigNumber(NaN);

  let move: BigNumber;
  if (ctx.unit === "%") {
    const lev = bn(ctx.leverage);
    if (!lev.isFinite() || lev.lte(0)) return new BigNumber(NaN);
    move = amt.div(100).div(lev).times(entry);
  } else {
    const size = bn(ctx.sizeAsset);
    move = size.isFinite() && size.gt(0) ? amt.div(size) : new BigNumber(0);
  }

  const signed = move.times(kindSign(ctx.kind));
  const isLong = ctx.side === "buy";
  return isLong ? entry.plus(signed) : entry.minus(signed);
}
