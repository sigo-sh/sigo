import BigNumber from "bignumber.js";

import type { ModelOrigin, RunEntry, WriteIntentSource } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";
import { TWAP_MIN_NOTIONAL } from "@sigla/trading-kernel/server";

import {
  MARGIN_REMOVAL_MIN_LIQUIDATION_DISTANCE_PCT,
  type TradingPolicy,
} from "../../entities/tradingPolicy";
import type { MarketType, OrderType } from "../../value-objects/write/writeIntentShape";

// 策略闸（ADR-0218 §1 第 3 段 / §2 / §4，SIGLA-1832 / 1833）：`(PricedIntent, 生效策略, 闸上下文) → allow | needs_approval | deny`
// + 理由码，纯函数、只做类型化字段比较（BigNumber，铁律 3）。
//
// - **deny**：不可关底线（kill switch、venue 禁用动作、每日 / 每分钟 action 预算、日亏上限）与意图本身不成立（价格保护、
//   白名单、杠杆上限、HL $10 下限）。两档都拦，不建审批 / 批准时不执行。
// - **needs_approval**：每笔确认档恒是；闸内自动档越界（单笔 / 当日累计 notional）、污染上下文、Routine 来源缺了自动写
//   四条件之一（ADR-0218 §5，SIGLA-1835：active 委托 ∧ 闸内自动档 ∧ Routine 开了「允许自动下单」且预算够 ∧ 未污染；
//   ADR-0370 删掉了「在场 skill 都是钉住的可信版本」第 5 条）、Run 不是
//   预设来源，或上下文里还有自定义端点 Run 的输出（ADR-0241 §5，SIGLA-1988 / 1996：自定义端点完全控制模型输出，交易限额只能限规模，
//   挡不住它生成的 tool call；它写进线程的内容也能影响下一个 Run），或聊天来源的这一轮从 Telegram 发起（ADR-0320 §8，SIG-80：
//   `channel_entry`，任何档位都转手机审批）。
// - **allow**：闸内自动档、以上都没触到。

/**
 * HL venue 声明的禁用动作（ADR-0218 §2 底线，ADR-0188 威胁 T1）：agent key 签得了，但 `vaultTransfer` 能把资金存进恶意 vault、
 * `agentSendAsset` 能在账户内跨 DEX 划转——永不成为 tool、写管线见到即拒。
 * 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint（L1 action 清单）
 */
export const HL_FORBIDDEN_ACTIONS = ["vaultTransfer", "agentSendAsset"] as const;

/**
 * 写管线认识的 HL L1 action（`order` 下单 / 平仓，`cancel` 撤单含 `twapCancel`，`modify` 改单 = `batchModify`，`position_tpsl`
 * 仓位止盈止损 = `order` positionTpsl + `trailingStop` + 替换时的 `cancel`；SIGLA-1838 `twap` = `twapOrder`、`isolated_margin` =
 * `updateIsolatedMargin`、`leverage` = `updateLeverage`；其余写 tool 接入时在这里加）。
 */
export type HlWriteAction =
  | "order"
  | "cancel"
  | "modify"
  | "position_tpsl"
  | "twap"
  | "isolated_margin"
  | "leverage"
  | (typeof HL_FORBIDDEN_ACTIONS)[number];

/** 拒绝码（闭合集，按优先级排：底线在前）：触碰即不建审批 / 批准时不执行。 */
export const WRITE_DENIAL_CODES = [
  "kill_switch",
  "forbidden_action",
  "daily_action_budget",
  "minute_action_limit",
  "daily_loss_limit",
  "daily_loss_unknown",
  "market_not_allowed",
  "price_protection",
  "price_moved",
  "below_min_notional",
  "leverage_above_limit",
] as const;
export type WriteDenialCode = (typeof WRITE_DENIAL_CODES)[number];

/** 需人审的理由码（确认卡据此标注「为什么要你确认」）。 */
export const WRITE_APPROVAL_REASONS = [
  "per_trade_confirmation",
  "tainted_context",
  "delegation_inactive",
  "routine_not_opted_in",
  "routine_budget_exhausted",
  "exceeds_order_notional",
  "exceeds_daily_notional",
  "liquidation_distance_low",
  "custom_endpoint",
  "routine_task_untrusted",
  // Telegram 来文发起的一轮（ADR-0320 §8，SIG-80）：任何档位都转手机审批
  "channel_entry",
  // webhook 交易闸（ADR-0305 §6，SIGLA-2445，`webhookSignalGate.ts`）：只降为需审批
  "webhook_action_missing",
  "webhook_action_mismatch",
  "webhook_ticker_mismatch",
  "webhook_price_deviation",
  "webhook_venue_unsupported",
] as const;
export type WriteApprovalReason = (typeof WRITE_APPROVAL_REASONS)[number];

/**
 * HL 单笔最小金额 $10（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order 的
 * 拒单示例 `Order must have minimum value of $10.`；spot 同为 10 USDC）。只拦开仓：reduce-only 平小仓交 HL 判。
 */
export const HL_MIN_ORDER_NOTIONAL_USD = "10";

export interface HlOrderGateInput {
  readonly action: HlWriteAction;
  readonly marketType: MarketType;
  /**
   * 白名单可匹配的标识（perp：coin；spot：wire coin、基础币、`BASE/USDC`）。null = 不受白名单约束：平仓（`hl__close_position`，
   * spec §6.2 维度只有价格保护）——白名单管的是 bot 能去哪儿交易，平掉已有仓位只减险，不能因白名单改了就平不掉。
   */
  readonly marketSymbols: readonly string[] | null;
  readonly orderType: OrderType;
  readonly reduceOnly: boolean;
  readonly notionalUsd: string;
  /** 经实仓核对的突破反手，仅这部分计入所有者名义额度。 */
  readonly openingNotionalUsd?: string;
  readonly adverseDeviationPct: string;
  /** perp 才有：该币当前杠杆。 */
  readonly leverage: number | null;
  /** 批准时：mark 相对确认卡那一刻的不利漂移（百分数）；建审批时为 null。 */
  readonly driftSinceApprovalPct: string | null;
}

/** bot 在该网络的当日用量（`calculators/write/tradingUsage.ts`）。 */
export interface TradingUsageInput {
  readonly dailyNotionalUsd: string;
  readonly dailyActions: number;
  readonly minuteActions: number;
}

/**
 * Routine 来源写意图的自动写授权（ADR-0218 §5 四条件里的 ①、③；② 是所有者档位、④ 是 `tainted`）。
 */
export interface RoutineGateInput {
  /** ① 该 venue 有 active 委托授权（且就是这个网络 / 这个 master）。 */
  readonly delegationActive: boolean;
  /** ③ Routine 开了「允许自动下单」时的预算余额（USD）；null = 没开。 */
  readonly remainingBudgetUsd: string | null;
  /** Routine 的 task 来自不可信来源（SIGLA-2027）：写意图一律人审，直到用户在表单里改过 task。 */
  readonly taskUntrusted: boolean;
}

export interface GateContext {
  readonly tainted: boolean;
  /**
   * 写意图的来源。`strategy_deployment` = strategy 的实盘部署按收盘下单（SIGLA-2041）：没有 Run、不调用模型，模型来源 / 端点上下文 /
   * 污染这几条不适用；档位、额度、底线照常（「需要人审」由策略入口按拒处理，spec §12 第 4 条）。
   */
  readonly source: WriteIntentSource;
  /**
   * 发起这一轮的入口（ADR-0320 §8，SIG-80）：只在 `source = user` 时读——`telegram` 即任何档位都至少 `needs_approval`（`channel_entry`）。
   * 非 Telegram 来文的 Run（App 聊天、Routine / webhook / 后台命令）与策略部署来源恒 `app`（非 user 来源不读这一位）。
   */
  readonly entry: RunEntry;
  /** `source = routine` 时的自动写授权；缺省（null）按「没开」处理。user 来源恒为 null。 */
  readonly routine: RoutineGateInput | null;
  /** 本次 Run 的模型来源；null = 拿不到（没有 Run / Run 已不在），与 `custom` 同样处理（fail-closed）。 */
  readonly modelOrigin: ModelOrigin | null;
  /**
   * 发起它的模型调用的输入上下文里还有自定义端点 Run 的输出或端点摘要（ADR-0241 §5 跨 Run 规则，SIGLA-1996；ADR-0242 §14）：本 Run 跑在
   * 预设服务商上也按端点处理。读 Run 的持久端点来源位 `customContext`（SIGLA-2025，驱逐后不丢），端点产出离开上下文后的新 Run 恢复。
   */
  readonly customEndpointContext: boolean;
  readonly killSwitch: boolean;
  readonly usage: TradingUsageInput;
  /**
   * 账户近 24 h 盈亏（USD，HL `portfolio` day）；null = 读不到，或这次写不开仓（`opensPositionOf` 为假，骨架不读）。闸只在开仓分支读它：
   * 读不到 → `daily_loss_unknown`（fail-closed）；不开仓时两种 null 等价。
   */
  readonly dayPnlUsd: string | null;
}

export type GateVerdict =
  | { readonly verdict: "allow"; readonly reasons: readonly [] }
  | { readonly verdict: "needs_approval"; readonly reasons: readonly WriteApprovalReason[] }
  | { readonly verdict: "deny"; readonly reasons: readonly WriteDenialCode[] };

/**
 * 策略部署来源的只减仓写（reduce-only 下单、撤单、仓位止盈止损 / 追踪止损，SIGLA-2042，spec §12 第 10 / 11 条）：不受 action 预算、
 * 单笔 / 当日名义上限、每笔确认档与 kill switch（SIGLA-2051，第 5 条）约束（也不计入用量，见 `tradingUsage.ts`）——降风险的写不该被额度挡住，挡住就平不掉仓；比 kill
 * switch 弱的档位也不该比它拦得更多（spec §12 第 5 条）。bot 自己的 Run / Routine 照旧。
 */
function isStrategyRiskReducing(context: GateContext, riskReducing: boolean): boolean {
  return context.source === "strategy_deployment" && riskReducing;
}

/**
 * 每种写都受的底线：kill switch、禁用动作、action 预算。`actionCount` = 这次要发几个 L1 action（下单 1；撤单 = 1 个 `cancel`
 * + 每个 TWAP 一个 `twapCancel`）——每次提交都扣 master 地址额度，被拒也扣。`riskReducing` = 这次写只减仓（策略来源据此免 action 预算）。
 */
function floorDenialsOf(
  action: HlWriteAction,
  actionCount: number,
  policy: TradingPolicy,
  context: GateContext,
  riskReducing = false,
): WriteDenialCode[] {
  const denials: WriteDenialCode[] = [];
  const strategyRiskReducing = isStrategyRiskReducing(context, riskReducing);
  // kill switch 只放行策略来源的只减仓写（SIGLA-2051，spec §12 第 5 条）：拉闸 = 让 AI 停手，bot 自己的 Run / Routine 照旧全拦
  if (context.killSwitch && !strategyRiskReducing) denials.push("kill_switch");
  if ((HL_FORBIDDEN_ACTIONS as readonly string[]).includes(action))
    denials.push("forbidden_action");
  if (strategyRiskReducing) return denials;
  if (context.usage.dailyActions + actionCount > policy.dailyActionBudget)
    denials.push("daily_action_budget");
  if (context.usage.minuteActions + actionCount > policy.perMinuteActionLimit)
    denials.push("minute_action_limit");
  return denials;
}

function denialsOf(
  order: HlOrderGateInput,
  policy: TradingPolicy,
  context: GateContext,
): WriteDenialCode[] {
  return [
    ...floorDenialsOf(order.action, 1, policy, context, order.reduceOnly),
    ...orderDenialsOf(order, policy, context),
  ];
}

/** 一笔订单自身的拒绝（日亏 / 白名单 / 价格保护 / 漂移 / $10 下限 / 杠杆上限），不含底线。 */
function orderDenialsOf(
  order: HlOrderGateInput,
  policy: TradingPolicy,
  context: GateContext,
): WriteDenialCode[] {
  const denials: WriteDenialCode[] = [];
  const opening = !order.reduceOnly;
  // 日亏只拦开仓：减仓永远放行
  if (opening && context.dayPnlUsd === null) denials.push("daily_loss_unknown");
  if (
    opening &&
    context.dayPnlUsd !== null &&
    safeBN(context.dayPnlUsd).lte(safeBN(policy.maxDailyLossUsd).negated())
  )
    denials.push("daily_loss_limit");
  if (policy.marketAllowlist !== null && order.marketSymbols !== null) {
    const allowed = new Set(policy.marketAllowlist.map((symbol) => symbol.toUpperCase()));
    if (!order.marketSymbols.some((symbol) => allowed.has(symbol.toUpperCase())))
      denials.push("market_not_allowed");
  }
  // 市价单的限价由服务端按滑点定，恒在保护内；只量模型给的限价
  if (
    order.orderType === "limit" &&
    safeBN(order.adverseDeviationPct).gt(policy.maxAdverseDeviationPct)
  )
    denials.push("price_protection");
  if (
    order.driftSinceApprovalPct !== null &&
    safeBN(order.driftSinceApprovalPct).gt(policy.maxAdverseDeviationPct)
  )
    denials.push("price_moved");
  if (opening && safeBN(order.notionalUsd).lt(HL_MIN_ORDER_NOTIONAL_USD))
    denials.push("below_min_notional");
  // reduce-only 只减仓不加杠杆，不受杠杆上限约束
  if (
    opening &&
    policy.maxLeverage !== null &&
    order.leverage !== null &&
    order.leverage > policy.maxLeverage
  )
    denials.push("leverage_above_limit");
  return denials;
}

export function gateHlOrder(
  order: HlOrderGateInput,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = denialsOf(order, policy, context);
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  const openingUsd = order.openingNotionalUsd ?? order.notionalUsd;
  return approvalVerdictOf(
    { orderUsd: openingUsd, addedUsd: openingUsd },
    policy,
    context,
    [],
    order.reduceOnly,
  );
}

/**
 * 批量下单（SIGLA-2209，ADR-0260 §3）：每笔照单笔维度判（日亏 / 白名单 / 价格保护 / 漂移 / $10 下限 / 杠杆上限，单笔上限比每一笔），
 * 当日累计 notional 与 Routine 预算按整批合计，action 预算按**笔数**计（比按 L1 action 计保守）；整批取最严：任一笔 deny 即整批
 * deny、任一笔要人审即整批要人审。
 */
export function gateHlOrders(
  orders: readonly HlOrderGateInput[],
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = [
    ...floorDenialsOf("order", orders.length, policy, context),
    ...orders.flatMap((order) => orderDenialsOf(order, policy, context)),
  ];
  if (denials.length > 0) return { verdict: "deny", reasons: [...new Set(denials)] };
  const notionals = orders.map((order) => safeBN(order.notionalUsd));
  return approvalVerdictOf(
    {
      orderUsd: BigNumber.max(...notionals).toFixed(),
      addedUsd: notionals.reduce((sum, notional) => sum.plus(notional), safeBN(0)).toFixed(),
    },
    policy,
    context,
  );
}

/**
 * 撤单（SIGLA-1836，spec §6.2 维度 = action 预算）：只过底线；bot 来源不设审批豁免（撤掉止损单也算撤单，不一定减险）——每笔确认档、
 * 污染上下文、Routine 四条件照常转人审。策略部署来源的撤单算只减仓（SIGLA-2042，ADR-0285 §5：部署只撤自己记下的单，覆盖层限本部署的币）。不产生 notional：额度类理由（单笔 / 当日 notional、Routine 预算余额）不参与，Routine
 * 仍须开了「允许自动下单」。
 */
export function gateHlCancel(
  actionCount: number,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = floorDenialsOf("cancel", actionCount, policy, context, true);
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  return approvalVerdictOf(null, policy, context, [], true);
}

/** 改单的一笔（SIGLA-1837）：开仓方向的单按下单同一组维度量。 */
export interface HlModifyGateRow {
  readonly marketSymbols: readonly string[];
  readonly kind: "limit" | "trigger";
  readonly reduceOnly: boolean;
  /** 新单 notional（整仓 TP/SL 为 null）。 */
  readonly notionalUsd: string | null;
  /** 限价对 mark 的不利偏离；触发单为 null。 */
  readonly adverseDeviationPct: string | null;
  readonly leverage: number | null;
}

export interface HlModifyGateInput {
  readonly rows: readonly HlModifyGateRow[];
  /** 开仓方向新单 notional 的最大值（单笔上限比它）。 */
  readonly maxOrderNotionalUsd: string;
  /** 相对原单的 notional 增量之和（当日累计 / Routine 预算比它）。 */
  readonly addedNotionalUsd: string;
  /** 批准时：现价让某笔会立即成交 / 触发（建意图时已拒，这里只会是价格动了）。 */
  readonly priceMoved: boolean;
}

/**
 * 改单（SIGLA-1837，spec §6.2 维度同下单）：一个 `batchModify` = 1 个 action 过底线；非 reduce-only 的单受日亏 / 白名单 / 价格
 * 保护 / $10 下限 / 杠杆上限；额度类理由按「开仓方向新单的最大 notional」（单笔）与「notional 增量」（当日累计 / Routine 预算）量——
 * 只改价不加量的单不重复吃额度。reduce-only（TP/SL）单只过底线。
 */
export function gateHlModify(
  modify: HlModifyGateInput,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = floorDenialsOf("modify", 1, policy, context);
  const opening = openingRowsOf(modify);
  if (opening.length > 0 && context.dayPnlUsd === null) denials.push("daily_loss_unknown");
  if (
    opening.length > 0 &&
    context.dayPnlUsd !== null &&
    safeBN(context.dayPnlUsd).lte(safeBN(policy.maxDailyLossUsd).negated())
  )
    denials.push("daily_loss_limit");
  const allowed =
    policy.marketAllowlist === null
      ? null
      : new Set(policy.marketAllowlist.map((symbol) => symbol.toUpperCase()));
  if (
    allowed !== null &&
    opening.some((row) => !row.marketSymbols.some((symbol) => allowed.has(symbol.toUpperCase())))
  )
    denials.push("market_not_allowed");
  if (
    opening.some(
      (row) =>
        row.adverseDeviationPct !== null &&
        safeBN(row.adverseDeviationPct).gt(policy.maxAdverseDeviationPct),
    )
  )
    denials.push("price_protection");
  if (modify.priceMoved) denials.push("price_moved");
  if (
    opening.some(
      (row) => row.notionalUsd !== null && safeBN(row.notionalUsd).lt(HL_MIN_ORDER_NOTIONAL_USD),
    )
  )
    denials.push("below_min_notional");
  if (
    policy.maxLeverage !== null &&
    opening.some((row) => row.leverage !== null && row.leverage > policy.maxLeverage!)
  )
    denials.push("leverage_above_limit");
  if (denials.length > 0) return { verdict: "deny", reasons: [...new Set(denials)] };
  return approvalVerdictOf(
    { orderUsd: modify.maxOrderNotionalUsd, addedUsd: modify.addedNotionalUsd },
    policy,
    context,
  );
}

/** 改单里开仓方向的新单（非 reduce-only）；非空即开仓（`gateHlModify` 与 `opensPositionOf` 共用这一条判据）。 */
function openingRowsOf(modify: HlModifyGateInput): readonly HlModifyGateRow[] {
  return modify.rows.filter((row) => !row.reduceOnly);
}

/**
 * 仓位止盈止损（SIGLA-1837，spec §6.2 维度 = 价格保护）：reduce-only、整仓，不产生 notional。底线按这次要发的 action 数（1 个
 * `order` positionTpsl + 1 个 `trailingStop` + 替换时 1 个 `cancel`）；批准时价格已让触发价会立即成交 / 激活价已越过即
 * `price_moved`。档位 / 污染 / Routine 四条件照常转人审（不设审批豁免：改掉止损也会加险）。
 */
export function gateHlPositionTpsl(
  actionCount: number,
  priceMoved: boolean,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = floorDenialsOf("position_tpsl", actionCount, policy, context, true);
  if (priceMoved) denials.push("price_moved");
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  return approvalVerdictOf(null, policy, context, [], true);
}

/**
 * HL TWAP 总额下限（`TWAP order value too small. Min is $100.` / spot `… 100 USDC.`，perp / spot / reduce-only 都适用，
 * docs/spikes/hl-twap-margin-leverage/FINDINGS.md；单一来源 kernel `TWAP_MIN_NOTIONAL`，这里转字符串给 BigNumber 比较）。
 */
export const TWAP_MIN_NOTIONAL_USD = String(TWAP_MIN_NOTIONAL);

/** TWAP 过闸要的事实：下单闸输入里与价格无关的那几项（TWAP 没有限价，不量价格保护 / 漂移）。 */
export type HlTwapGateInput = Pick<
  HlOrderGateInput,
  "marketType" | "marketSymbols" | "reduceOnly" | "notionalUsd" | "leverage"
>;

/**
 * TWAP（SIGLA-1838，spec §6.2）：一个 `twapOrder` = 1 个 action 过底线；开仓方向（非 reduce-only）受日亏 / 杠杆上限；白名单照下单；
 * 没有价格（HL 单片滑点 3% 兜底），不量价格保护 / 漂移；总额按批准时 mark 一次计入单笔 / 当日累计 notional 与 Routine 预算。$100 下限
 * 对 perp / spot / reduce-only 都成立（实测），所以 reduce-only 也拦（`below_min_notional`）。
 */
export function gateHlTwap(
  twap: HlTwapGateInput,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials: WriteDenialCode[] = denialsOf(
    {
      ...twap,
      action: "twap",
      orderType: "market",
      adverseDeviationPct: "0",
      driftSinceApprovalPct: null,
    },
    policy,
    context,
  ).filter((code) => code !== "below_min_notional");
  if (safeBN(twap.notionalUsd).lt(TWAP_MIN_NOTIONAL_USD)) denials.push("below_min_notional");
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  return approvalVerdictOf(
    { orderUsd: twap.notionalUsd, addedUsd: twap.notionalUsd },
    policy,
    context,
  );
}

/** 逐仓保证金过闸要的事实：是否减保证金 + 调整后强平距离（%，null = 调整后不会被强平）。 */
export interface HlIsolatedMarginGateInput {
  readonly removing: boolean;
  readonly newLiquidationDistancePct: string | null;
}

/**
 * 逐仓保证金（SIGLA-1838，spec §6.2 维度 = 减保证金后的强平距离）：1 个 action 过底线；不产生 notional（Routine 仍须开了「允许自动
 * 下单」，预算不扣）。加保证金只减险；减保证金后强平距离低于平台下限（`MARGIN_REMOVAL_MIN_LIQUIDATION_DISTANCE_PCT`）→ 闸内自动档
 * 转人审。距离 null = 调整后不会被强平。
 */
export function gateHlIsolatedMargin(
  margin: HlIsolatedMarginGateInput,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = floorDenialsOf("isolated_margin", 1, policy, context);
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  const tooClose =
    margin.removing &&
    margin.newLiquidationDistancePct !== null &&
    safeBN(margin.newLiquidationDistancePct).lt(MARGIN_REMOVAL_MIN_LIQUIDATION_DISTANCE_PCT);
  return approvalVerdictOf(null, policy, context, tooClose ? ["liquidation_distance_low"] : []);
}

/**
 * 杠杆（SIGLA-1838，spec §6.2 维度 = HL 杠杆上限 ∧ 所有者杠杆上限）：1 个 action 过底线；目标杠杆超过所有者上限即拒（HL 上限建意图时
 * 已拒）。只有 user 来源（事实表 `sources`）。
 */
export function gateHlLeverage(
  leverage: number,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  const denials = floorDenialsOf("leverage", 1, policy, context);
  if (policy.maxLeverage !== null && leverage > policy.maxLeverage)
    denials.push("leverage_above_limit");
  if (denials.length > 0) return { verdict: "deny", reasons: denials };
  return approvalVerdictOf(null, policy, context);
}

/**
 * 一次写过策略闸要的交易所事实（SIG-24）：写管线子类按 `kind` 描述「这是哪种写 + 这道闸要看的事实」，骨架据此判开不开仓、组装
 * `GateContext`，再交 `gateHlWrite` 分派到对应的 `gateHl*`。新增写操作 = 在这里加一个 `kind`，`gateHlWrite` 的穷尽 switch 逼着补全。
 */
export type HlWriteGateFacts =
  | { readonly kind: "order"; readonly order: HlOrderGateInput }
  | { readonly kind: "orders"; readonly orders: readonly HlOrderGateInput[] }
  | { readonly kind: "cancel"; readonly actionCount: number }
  /** null = 现价已让新单立即成交 / 触发，量不了：直接 deny `price_moved`（不过底线，与改单一贯行为一致）。 */
  | { readonly kind: "modify"; readonly modify: HlModifyGateInput | null }
  | { readonly kind: "position_tpsl"; readonly actionCount: number; readonly priceMoved: boolean }
  | { readonly kind: "twap"; readonly twap: HlTwapGateInput }
  | { readonly kind: "isolated_margin"; readonly margin: HlIsolatedMarginGateInput }
  | { readonly kind: "leverage"; readonly leverage: number };

/**
 * 这次写是否开仓（日亏底线只约束开仓，骨架据此决定读不读日亏）：order / twap = 非 reduce-only；orders / modify = 有一笔非 reduce-only
 * （modify 量不了时不开仓：直接 `price_moved`）；撤单 / 仓位止盈止损 / 逐仓保证金 / 杠杆恒不开仓。与各 `gateHl*` 看的是同一份 `reduceOnly`。
 */
export function opensPositionOf(facts: HlWriteGateFacts): boolean {
  switch (facts.kind) {
    case "order":
      return !facts.order.reduceOnly;
    case "orders":
      return facts.orders.some((order) => !order.reduceOnly);
    case "modify":
      return facts.modify !== null && openingRowsOf(facts.modify).length > 0;
    case "twap":
      return !facts.twap.reduceOnly;
    case "cancel":
    case "position_tpsl":
    case "isolated_margin":
    case "leverage":
      return false;
    default:
      return unreachable(facts);
  }
}

/** 按 `kind` 分派到对应的 `gateHl*`（穷尽 switch）。 */
export function gateHlWrite(
  facts: HlWriteGateFacts,
  policy: TradingPolicy,
  context: GateContext,
): GateVerdict {
  switch (facts.kind) {
    case "order":
      return gateHlOrder(facts.order, policy, context);
    case "orders":
      return gateHlOrders(facts.orders, policy, context);
    case "cancel":
      return gateHlCancel(facts.actionCount, policy, context);
    case "modify":
      return facts.modify === null
        ? { verdict: "deny", reasons: ["price_moved"] }
        : gateHlModify(facts.modify, policy, context);
    case "position_tpsl":
      return gateHlPositionTpsl(facts.actionCount, facts.priceMoved, policy, context);
    case "twap":
      return gateHlTwap(facts.twap, policy, context);
    case "isolated_margin":
      return gateHlIsolatedMargin(facts.margin, policy, context);
    case "leverage":
      return gateHlLeverage(facts.leverage, policy, context);
    default:
      return unreachable(facts);
  }
}

function unreachable(facts: never): never {
  throw new Error(`unknown write gate facts: ${JSON.stringify(facts)}`);
}

/**
 * 人审理由。`notional = null` = 这次写不产生 notional（撤单 / 止盈止损），额度类理由不参与；`orderUsd` 比单笔上限，`addedUsd`
 * 比当日累计与 Routine 预算（下单两者相同；改单 = 最大新单 / 增量）。策略来源的只减仓写不受档位与名义上限约束（`riskReducing`）。
 */
function approvalVerdictOf(
  notional: { readonly orderUsd: string; readonly addedUsd: string } | null,
  policy: TradingPolicy,
  context: GateContext,
  extra: readonly WriteApprovalReason[] = [],
  riskReducing = false,
): GateVerdict {
  if (isStrategyRiskReducing(context, riskReducing))
    return extra.length === 0
      ? { verdict: "allow", reasons: [] }
      : { verdict: "needs_approval", reasons: [...extra] };
  const reasons: WriteApprovalReason[] = [];
  if (policy.mode === "per_trade") reasons.push("per_trade_confirmation");
  // 策略部署来源不调用模型（ADR-0224）：污染与模型来源两条防的风险不存在（spec §12 第 12 条）
  const modelInLoop = context.source !== "strategy_deployment";
  if (modelInLoop && context.tainted) reasons.push("tainted_context");
  if (modelInLoop && (context.modelOrigin !== "preset" || context.customEndpointContext))
    reasons.push("custom_endpoint");
  // Telegram 来文发起的一轮（ADR-0320 §8）：一句话就能在额度内自动下单，入口闸不住——一律转手机审批（deny 仍是 deny，已在前面返回）
  if (context.source === "user" && context.entry === "telegram") reasons.push("channel_entry");
  const orderUsd = notional === null ? null : safeBN(notional.orderUsd);
  const addedUsd = notional === null ? null : safeBN(notional.addedUsd);
  if (context.source === "routine") {
    const routine = context.routine;
    if (routine !== null && !routine.delegationActive) reasons.push("delegation_inactive");
    if (routine === null || routine.remainingBudgetUsd === null)
      reasons.push("routine_not_opted_in");
    else if (addedUsd !== null && addedUsd.gt(routine.remainingBudgetUsd))
      reasons.push("routine_budget_exhausted");
    if (routine?.taskUntrusted === true) reasons.push("routine_task_untrusted");
  }
  if (orderUsd !== null && orderUsd.gt(policy.maxOrderNotionalUsd))
    reasons.push("exceeds_order_notional");
  if (
    addedUsd !== null &&
    addedUsd.plus(context.usage.dailyNotionalUsd).gt(policy.maxDailyNotionalUsd)
  )
    reasons.push("exceeds_daily_notional");
  reasons.push(...extra);
  return reasons.length === 0
    ? { verdict: "allow", reasons: [] }
    : { verdict: "needs_approval", reasons };
}
