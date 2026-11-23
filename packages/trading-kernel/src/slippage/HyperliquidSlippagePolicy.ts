/**
 * HyperliquidSlippagePolicy —— HL「最大滑点」固定口径的单一常量源（perps / spot 共用）。
 *
 * HL 无原生市价单：市价 = 参考价叠加滑点上限后的 IOC limit。官方文档：「TP/SL market orders
 * have a slippage tolerance of 10%」（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl）；
 * trigger 单 `p` 由客户端给定（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order）。
 * 官方客户端 wire 实测与文档一致：独立 Stop/Take Market、attached normalTpsl、positionTpsl 均固定 10%。
 *
 * | 路径 | 上限 | 本模块 |
 * |---|---|---|
 * | 下单区普通市价单（含现货市价） | **用户可调，默认 8%** | `DEFAULT_MAX_SLIPPAGE_BPS` |
 * | 独立 Stop/Take Market 条件单 | 固定 10% | `TRIGGER_MARKET_MAX_SLIPPAGE_BPS` |
 * | 平仓 / 反手 / Close All（非下单区发起） | 固定 8% | `CLOSE_POSITION_MAX_SLIPPAGE_BPS` |
 * | 随父单挂载的 market TP/SL（normalTpsl） | 固定 10% | `ATTACHED_TPSL_MAX_SLIPPAGE_BPS` |
 * | 已有持仓的 market TP/SL（positionTpsl） | 固定 10% | `POSITION_TPSL_MAX_SLIPPAGE_BPS` |
 *
 * 官方把用户可调值持久化在 `localStorage.hyperliquid.max_slippage`（比率，如 `0.08`）——
 * 我们对应存 `@sigla/trade-settings` 的 `maxSlippageBps`（bps 整数），语义同源、单位不同。
 * 官方 wire 对拍（SIGLA-1098，2026-10-07 testnet SOL）：独立 Stop/Take Market 四种单型恒为
 * trigger ×1.10（买）/ ×0.90（卖），官方 Max slippage 设 3% 与 8% 两档系数不变 ⇒ 常量不吃设置；
 * supersede SIGLA-384（2026-08-26 测得 ×0.92）。随父单 normalTpsl 同为 10%（SIGLA-1143，
 * 2026-10-08 实测，官方设 5% 不变），supersede SIGLA-321。官方 Adjust Max Slippage 模态原文：
 * 「Closing positions will use max slippage of 8% and market TP/SL orders will use max slippage of 10%.」
 *
 * 全程 BigNumber（滑点是比率，不豁免金融算术硬规则）。
 */
import BigNumber from "bignumber.js";

/** 下单区市价单默认最大滑点：8%（用户可在交易设置里改）。 */
export const DEFAULT_MAX_SLIPPAGE_BPS = 800;

/** 独立 Stop/Take Market 条件单的保护带宽：固定 10%，不随用户设置变（SIGLA-1098，2026-10-07 实测）。 */
export const TRIGGER_MARKET_MAX_SLIPPAGE_BPS = 1000;

/** 平仓 / 反手 / Close All 的最大滑点：固定 8%，**不随用户设置变**（官方弹窗原文所限）。 */
export const CLOSE_POSITION_MAX_SLIPPAGE_BPS = 800;

/** 随父单挂载的 market TP/SL 最大滑点：固定 10%，**不随用户设置变**（SIGLA-1143，2026-10-08 实测）。 */
export const ATTACHED_TPSL_MAX_SLIPPAGE_BPS = 1000;

/** 已有持仓的 market TP/SL 最大滑点：固定 10%，**不随用户设置变**。 */
export const POSITION_TPSL_MAX_SLIPPAGE_BPS = 1000;

/** @deprecated 请按关联对象使用 attached 或 position TP/SL policy。 */
export const MARKET_TPSL_MAX_SLIPPAGE_BPS = POSITION_TPSL_MAX_SLIPPAGE_BPS;

/**
 * 用户偏好可填区间：0.01%–100%。官方拒收 0（Adjust Max Slippage 弹窗 Confirm 不关、值不变，
 * SIGLA-1032 审计轮 2026-10-06 同号实测，GitBook 未公开）——0 滑点的市价单保护价 = mid，几乎必不成交。下界取 1 bps 即两位小数
 * 输入口径下的最小非零值。执行路径另按 side 应用保护边界。
 */
export const MIN_USER_MAX_SLIPPAGE_BPS = 1;
export const MAX_USER_MAX_SLIPPAGE_BPS = 10_000;

/** 普通市价卖单保护价的有效滑点上限：70%（官方客户端实测，GitBook 未公开）。 */
const SELL_MARKET_SLIPPAGE_CAP_BPS = new BigNumber(7_000);

/**
 * 已存 / 已写入值的修复口径：越上界夹到 100%；NaN 与低于下界（含旧 bug 落库的 0、负数）回落默认 8%
 * ——它们不是用户有意设的 0.01%。用户输入的拒收另由 `percentToMaxSlippageBps` 负责。
 */
function clampMaxSlippageBpsValue(bps: BigNumber): BigNumber {
  const floored = bps.integerValue(BigNumber.ROUND_FLOOR);
  if (floored.isNaN() || floored.lt(MIN_USER_MAX_SLIPPAGE_BPS)) {
    return new BigNumber(DEFAULT_MAX_SLIPPAGE_BPS);
  }
  return BigNumber.min(floored, MAX_USER_MAX_SLIPPAGE_BPS);
}

/** 规范到可填区间（非整数 bps 向下取整——bps 是最小刻度；低于下界 / NaN 回落默认）。 */
export function clampMaxSlippageBps(bps: number): number {
  return clampMaxSlippageBpsValue(new BigNumber(bps)).toNumber();
}

/** bps → 百分比展示串（对齐官方 `8.00%` 两位小数口径，不带 `%`）。 */
export function maxSlippageBpsToPercent(bps: number): string {
  return new BigNumber(bps).dividedBy(100).toFixed(2);
}

/**
 * 百分比输入串 → bps（`"8"` / `"8.00"` → 800）；空串 / NaN / 负数 / 向下取整后低于下界
 * （`"0"` / `"0.001"`，对齐官方拒收 0）→ null（交调用方保留原值）。超过 100% 夹到上界。
 */
export function percentToMaxSlippageBps(percent: string): number | null {
  const parsed = new BigNumber(percent);
  if (!parsed.isFinite()) return null;
  const bps = parsed.multipliedBy(100).integerValue(BigNumber.ROUND_FLOOR);
  if (bps.lt(MIN_USER_MAX_SLIPPAGE_BPS)) return null;
  return BigNumber.min(bps, MAX_USER_MAX_SLIPPAGE_BPS).toNumber();
}

/**
 * 设置框编辑串规范化：拒绝非法 token，超过两位小数整拒（不截断，SIGLA-1314——粘贴 `1.234`
 * 值不变；逐键键入第三位小数时同一拒绝落回原两位小数值，视觉等价于被吞），超过 100% 即时夹成 `100.00`。
 * 空串与尾随小数点是可继续输入的中间态。
 */
export function normalizeMaxSlippagePercentInput(input: string): string | null {
  if (!/^\d*(?:\.\d*)?$/.test(input)) return null;
  if (input === "") return input;

  const [integer = "", fraction] = input.split(".");
  if (fraction !== undefined && fraction.length > 2) return null;
  const normalized = fraction === undefined ? integer : `${integer}.${fraction}`;
  const parsed = new BigNumber(normalized);
  if (!parsed.isFinite()) return null;
  return parsed.gt(100) ? "100.00" : normalized;
}

/**
 * 普通市价执行滑点率：buy 使用完整偏好；sell 最高 70%，避免零/负保护价。
 * 低于下界的偏好（纵深防御，正常已被写入/读时修复挡住）按默认 8% 处理，不产出保护价 = mid 的单。
 */
export function effectiveMarketSlippageRate(side: "buy" | "sell", slippageBps: number): BigNumber {
  const userBps = clampMaxSlippageBpsValue(new BigNumber(slippageBps));
  const effectiveBps =
    side === "sell" ? BigNumber.min(userBps, SELL_MARKET_SLIPPAGE_CAP_BPS) : userBps;
  return effectiveBps.dividedBy(10_000);
}
