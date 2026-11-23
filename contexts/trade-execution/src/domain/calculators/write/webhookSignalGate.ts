import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { WebhookSignalReason } from "../../value-objects/write/webhookSignalReasons";
import type { OrderSide } from "../../value-objects/write/writeIntentShape";
import type { GateVerdict, WriteApprovalReason } from "./writePolicyGate";

export {
  WEBHOOK_SIGNAL_REASONS,
  type WebhookSignalReason,
} from "../../value-objects/write/webhookSignalReasons";

// webhook 交易闸（ADR-0305 §6，SIGLA-2445）：webhook 来件唤起的 Run，写意图在 ADR-0218 §5 四条件之外再过三条确定性校验——方向一致、
// 标的一致、信号价偏离不超价格保护。全部由这里的纯函数判，不信模型；任一不过只把「放行」降为「需审批」，从不拒（用户本人发错模板时仍
// 能在卡上批准）。只为 HL perp / spot 定义；其他 venue 一律人审。

/** 写意图的一笔（一次写可能有几笔：批量下单、撤几张单）。 */
export interface WebhookSignalLeg {
  /** 能代表这一笔标的的 HL 标识（perp：coin，含 `kPEPE` / `dex:COIN`；spot：wire coin、`BASE/USDC`、基础币）。 */
  readonly symbols: readonly string[];
  /** 买向 / 卖向；null = 这种写没有方向（撤单、调逐仓保证金）。 */
  readonly direction: OrderSide | null;
  /** 只减仓（reduce-only 单、平仓、撤单、仓位止盈止损）。 */
  readonly reduceOnly: boolean;
  /** 该币当前 mark；null = 这种写没读 mark（撤单），不量信号价偏离。 */
  readonly markPx: string | null;
}

/** 闸要的来件字段：只读这三项，`size` 只是给模型的提示、闸不读（ADR-0305 §6）。 */
export interface WebhookGateSignal {
  readonly action?: "buy" | "sell" | "close" | undefined;
  readonly ticker?: string | undefined;
  readonly price?: string | undefined;
}

export interface WebhookSignalCheck {
  readonly reasons: readonly WebhookSignalReason[];
  /** 信号价相对 mark 的最大偏离（百分数，2 位）；来件没给 price / 没有 mark 为 null。卡上写「偏离 mark 4.1%」。 */
  readonly deviationPct: string | null;
}

/** 去交易所前缀后剩下的合约后缀（`.P` / `PERP` / `-PERP` / `_PERP`）。 */
const CONTRACT_SUFFIX = /(?:\.P|[-_.]?PERP)$/;
/** 计价币后缀（可带 `/` `-` `_` 分隔）。 */
const QUOTE_SUFFIX = /[/_-]?(?:USDT|USDC|USD)$/;
const BARE_SYMBOL = /^[A-Z0-9]+$/;
/** HL 千倍币（`kPEPE`）：小写 k + 大写 / 数字开头的币名。 */
const KILO_COIN = /^k[A-Z0-9]/;
/** 别家交易所的千倍合约前缀（`1000PEPEUSDT.P`），等价于 HL 的 `k`。 */
const KILO_PREFIX = "1000";

/**
 * 来件 ticker → 规范化的基础币（大写）：去交易所前缀（`BINANCE:`）、去合约后缀（`.P` / `PERP`）、去计价币（`USDT` / `USDC` / `USD`）。
 * 规范化不出（空、带别的符号）为 null。只校验、不做映射表（ticker 到 coin 的选择是模型的事）。
 */
export function normalizeSignalTicker(ticker: string): string | null {
  let symbol = ticker.trim().toUpperCase();
  const colon = symbol.lastIndexOf(":");
  if (colon >= 0) symbol = symbol.slice(colon + 1);
  symbol = symbol.replace(CONTRACT_SUFFIX, "").replace(QUOTE_SUFFIX, "");
  return BARE_SYMBOL.test(symbol) ? symbol : null;
}

/** 意图一笔的标识 → 可比对的规范名集合（HIP-3 `dex:COIN` 去前缀；`kPEPE` 同时认 `KPEPE` 与 `PEPE`）。 */
function legCandidates(symbols: readonly string[]): Set<string> {
  const candidates = new Set<string>();
  for (const symbol of symbols) {
    const normalized = normalizeSignalTicker(symbol);
    if (normalized === null) continue;
    candidates.add(normalized);
    const bare = symbol.slice(symbol.lastIndexOf(":") + 1);
    if (KILO_COIN.test(bare)) candidates.add(normalized.slice(1));
  }
  return candidates;
}

/** 来件规范名 → 比对用的名字（`1000PEPE` 另认 `PEPE`）。 */
function signalCandidates(normalized: string): readonly string[] {
  return normalized.startsWith(KILO_PREFIX) && normalized.length > KILO_PREFIX.length
    ? [normalized, normalized.slice(KILO_PREFIX.length)]
    : [normalized];
}

function directionMatches(action: "buy" | "sell" | "close", leg: WebhookSignalLeg): boolean {
  if (action === "close") return leg.reduceOnly;
  return leg.direction === action;
}

/** |price − mark| / mark × 100（BigNumber）。 */
function deviationOf(price: string, markPx: string): BigNumber | null {
  const mark = safeBN(markPx);
  if (!mark.isFinite() || mark.lte(0)) return null;
  return safeBN(price).minus(mark).abs().div(mark).times(100);
}

/**
 * 来件信号 × 写意图 → 没过的那几条。`legs` 空（没有可比的写）按方向不一致收（fail-closed）。
 * - 方向：buy ⇒ 每笔都是买向（开多 / 平空）；sell ⇒ 每笔都是卖向（反手两笔都是卖向，照放）；close ⇒ 每笔都只减仓。
 * - 标的：来件有 ticker 时每笔都要对上。
 * - 偏离：来件有 price 时，读了 mark 的每笔取最大偏离，超 `maxDeviationPct` 即不过（绝对偏离，不分方向）。
 */
export function webhookSignalCheck(
  venue: string,
  signal: WebhookGateSignal,
  legs: readonly WebhookSignalLeg[],
  maxDeviationPct: string,
): WebhookSignalCheck {
  if (venue !== "hl") return { reasons: ["webhook_venue_unsupported"], deviationPct: null };
  const reasons: WebhookSignalReason[] = [];
  if (signal.action === undefined) reasons.push("webhook_action_missing");
  else if (legs.length === 0 || !legs.every((leg) => directionMatches(signal.action!, leg)))
    reasons.push("webhook_action_mismatch");

  if (signal.ticker !== undefined) {
    const normalized = normalizeSignalTicker(signal.ticker);
    const names = normalized === null ? [] : signalCandidates(normalized);
    const matched =
      legs.length > 0 &&
      legs.every((leg) => {
        const candidates = legCandidates(leg.symbols);
        return names.some((name) => candidates.has(name));
      });
    if (!matched) reasons.push("webhook_ticker_mismatch");
  }

  let deviation: BigNumber | null = null;
  if (signal.price !== undefined) {
    for (const leg of legs) {
      if (leg.markPx === null) continue;
      const legDeviation = deviationOf(signal.price, leg.markPx);
      if (legDeviation === null) continue;
      if (deviation === null || legDeviation.gt(deviation)) deviation = legDeviation;
    }
    if (deviation !== null && deviation.gt(maxDeviationPct))
      reasons.push("webhook_price_deviation");
  }
  return {
    reasons,
    deviationPct: deviation === null ? null : deviation.toFixed(2, BigNumber.ROUND_HALF_UP),
  };
}

/**
 * 把三条校验并进策略闸结论：拒绝原样回（底线优先）；没过的几条追加为人审理由——「放行」降为「需审批」，「需审批」多列几条。
 */
export function withWebhookSignal(
  verdict: GateVerdict,
  reasons: readonly WebhookSignalReason[],
): GateVerdict {
  if (verdict.verdict === "deny" || reasons.length === 0) return verdict;
  const existing: readonly WriteApprovalReason[] = verdict.reasons;
  return {
    verdict: "needs_approval",
    reasons: [...existing, ...reasons.filter((code) => !existing.includes(code))],
  };
}
