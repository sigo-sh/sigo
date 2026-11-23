/**
 * assessOrderDraft —— 永续下单票逐侧裁决（application 层私有零件，React-free）。
 *
 * 吃 Order Draft + 市场上下文，吐按优先级排好的问题与可提交时的写侧意图（ADR-0107 决策 2）：
 * - 原 PerpsOrderForm 的裸校验谓词（hasSize / lot / tick / trigger / mid）→ 问题
 * - 原 ui/services/buildPlaceOrderVars 的「UI 词汇 → HL 语义」坍缩（basis→size、
 *   TIF→Gtc/Ioc/Alo、tab→limit/market）→ `vars`
 *
 * 呈现（按钮态 / 字段反馈 / 尝试聚焦）不在这里：问题经 `PERPS_ORDER_ISSUE_RULES` 与 shared-kernel
 * `presentSideVerdict` 投影成 `PerpsSideVerdict`（ADR-0107 Addendum B）。本文件只经 ticket
 * runtime 测试，不直测（决策 6）。
 *
 * trailingStop 走 HL 原生 `trailingStop` action（服务端持有并追踪水位线，无 cloid / 无 builder），
 * 回撤判别联合由 `resolveTrailingRetracement` 派生；契约见 `.scratch/hl-trailing-stop/FINDINGS.md`。
 * twap 走 HL `twapOrder`（无 cloid / 无 builder，市价滑点执行），minutes 由 computeTwapSchedule 派生。
 * scale 走 HL `order`（一次签名发 N 个带 cloid 的 limit 子单），阶梯由 computeScaleLadder 在提交层派生。
 * TP/SL 随单挂载在 limit/market intent 中坍缩为 attachedTpsl。
 * 金融数值全程 BigNumber；size/price 出口经 `PerpMarket.format*`。
 */
import { safeBN } from "@sigla/shared-kernel";
import {
  postOnlyCrossedSide,
  TWAP_MIN_NOTIONAL,
  type computeTwapSchedule,
  type RaisedIssue,
  type SidePresentation,
} from "@sigla/trading-kernel";

import {
  isFunctionalTab,
  isTrailingStop,
  needsLimitPrice,
  needsTriggerPrice,
  triggerDirectionValid,
  triggerSpec,
} from "../../../domain/calculators/orderDraftSelectors";
import { computeScaleLadder } from "../../../domain/calculators/scaleLadder";
import { resolveTrailingRetracement } from "../../../domain/calculators/trailingStop";
import type { PerpsBbo } from "../../../domain/entities/OrderBookProjection";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { OrderDraftVars } from "../../../domain/value-objects/orderIntent";
import type {
  AttachedTpslDirectionRequirement,
  OrderDraftBlocker,
  OrderDraftIssueField,
  TriggerDirectionRequirement,
} from "../../../domain/value-objects/orderIssue";
import { assessChaseStart } from "../chase/chaseStart";
import {
  draftMaxOrderSize,
  draftMaxReferencePrice,
  hasOrderSizeInput,
  resolveOrderSize,
  type OrderSizeContext,
} from "../submit/OrderSubmission";
import { buildAttachedTpsl, buildVars, computeDraftTwapSchedule } from "./orderDraftVars";
import { PERPS_ORDER_ISSUE_RULES } from "./orderIssueRules";
import { attachedTpslEntryPrice } from "./tpslBinding";
import { resolveTwapAdvanced } from "./twapAdvanced";

export interface AssessOrderContext extends OrderSizeContext {
  readonly calculateScaleLadder?: typeof computeScaleLadder;
  readonly calculateTwapSchedule?: typeof computeTwapSchedule;
  /**
   * 下单区普通市价单的最大滑点（bps）——**用户设置项**；独立 Stop/Take Market 使用固定 policy。
   * 必填：壳必须把用户设置显式喂进来，避免又冒出一个各写各的默认常量；默认值住
   * `@sigla/trading-kernel` 的 `DEFAULT_MAX_SLIPPAGE_BPS`。
   */
  readonly maxSlippageBps: number;
  /** ALO 下单前置校验所需的实时最优买卖价；盘口未就绪时缺省，由 HL 继续兜底。 */
  readonly bbo?: PerpsBbo;
  readonly chase?: {
    readonly activeCount: number;
    readonly hasActiveFor: (coin: string, side: OrderSide) => boolean;
    readonly boundaryFor: (side: OrderSide) => {
      readonly boundaryPrice: string | null;
      readonly distanceExceeded: boolean;
      readonly valid: boolean;
    };
  };
}

export type PerpsRaisedIssue = RaisedIssue<OrderDraftBlocker, OrderDraftIssueField>;
export type PerpsSidePresentation = SidePresentation<OrderDraftBlocker, OrderDraftIssueField>;

export interface OrderDraftAssessment {
  readonly canSubmit: boolean;
  /** 首条即主原因；空 = 可提交。 */
  readonly issues: ReadonlyArray<PerpsRaisedIssue>;
  readonly canPreview: boolean;
  /** 可提交时的写侧意图；有问题时为 null。 */
  readonly vars: OrderDraftVars | null;
}

function resolveTriggerDirectionRequirement(
  draft: Pick<OrderDraft, "tab" | "side">,
): TriggerDirectionRequirement | undefined {
  const spec = triggerSpec(draft.tab);
  if (spec === null) return undefined;
  if (spec.tpsl === "sl") {
    return draft.side === "buy" ? "stopBuyAboveMark" : "stopSellBelowMark";
  }
  return draft.side === "buy" ? "takeBuyBelowMark" : "takeSellAboveMark";
}

/** 同一 code 落到可聚焦的更细字段（Scale 哪一端、TWAP 上限还是下限）或带结构化参数。 */
function raiseIssue(
  code: OrderDraftBlocker,
  draft: OrderDraft,
  ctx: AssessOrderContext,
  attachedRequirements: ReadonlyMap<"tp" | "sl", AttachedTpslDirectionRequirement>,
): PerpsRaisedIssue {
  if (code === "invalidTwapPriceBound") {
    return { code, field: draft.side === "sell" ? "twapMinPrice" : "twapMaxPrice" };
  }
  if (code === "invalidScaleRange") {
    const startValid =
      safeBN(draft.scaleStartPrice).gt(0) && ctx.market.isValidPriceTick(draft.scaleStartPrice);
    return { code, field: startValid ? "scaleEndPrice" : "scaleStartPrice" };
  }
  if (code === "invalidTriggerDirection") {
    const requirement = resolveTriggerDirectionRequirement(draft);
    return requirement === undefined ? { code } : { code, params: { requirement } };
  }
  if (code === "invalidAttachedTp" || code === "invalidAttachedSl") {
    const requirement = attachedRequirements.get(code === "invalidAttachedTp" ? "tp" : "sl");
    return requirement === undefined ? { code } : { code, params: { requirement } };
  }
  return { code };
}

/**
 * 评估草稿可提交性并坍缩写侧意图。问题按 push 顺序即优先级（首条 = 主原因）；
 * UI 自留的只有钱包门控与 mutation pending。
 */
export function assessOrderDraft(draft: OrderDraft, ctx: AssessOrderContext): OrderDraftAssessment {
  if (draft.orderBasis === "margin" && !ctx.canUseTradingMode) {
    return {
      canSubmit: false,
      issues: [{ code: "tradingModeNotReady" }],
      canPreview: false,
      vars: null,
    };
  }
  const blockers: OrderDraftBlocker[] = [];
  const attachedRequirements = new Map<"tp" | "sl", AttachedTpslDirectionRequirement>();

  // limit/market/twap/scale 可提交；trigger 是独立条件单路径。
  if (!isFunctionalTab(draft.tab)) blockers.push("unsupportedTab");
  // reduce-only 可减量为 0（同向 / 无仓 / 账户未到）：任何 size 都会被 HL 拒，Size 空也拦，
  // 且排在 missingSize 前当主原因——官方此时按钮已是 `Reduce Only Too Large`（SIGLA-1091）。
  // Stop / Take 触发单例外：reduce-only 在触发时刻才结算，挂单时持仓不代表触发时持仓，官方前端
  // 不预拦、超仓 / 无仓照挂成功（testnet 实测，SIGLA-1091），这里也不拦，交 HL 在触发时裁决。
  const reduceOnlyMax =
    draft.reduceOnly && triggerSpec(draft.tab) === null ? draftMaxOrderSize(draft, ctx) : null;
  const reduceOnlyExhausted = reduceOnlyMax !== null && reduceOnlyMax.lte(0);
  if (reduceOnlyExhausted) blockers.push("reduceOnlyTooLarge");
  if (!hasOrderSizeInput(draft)) blockers.push("missingSize");
  // twap 运行时长须落 [5m, 7d]（HL `m` 校验同区间），越界即拦。
  if (draft.tab === "twap") {
    const schedule = computeDraftTwapSchedule(draft, ctx.calculateTwapSchedule);
    if (!schedule.valid) blockers.push("invalidTwapDuration");
    const advanced = resolveTwapAdvanced(draft, ctx);
    if (advanced.invalidTrigger) blockers.push("invalidTwapTrigger");
    if (advanced.invalidPriceBound) blockers.push("invalidTwapPriceBound");
    // 总名义额 < 100 USDC 后端必拒；按 mid 估（TWAP 无提交价），mid 缺失不判，不造假拦截。
    if (ctx.mid !== undefined && hasOrderSizeInput(draft)) {
      const size = safeBN(resolveOrderSize(draft, ctx));
      if (size.gt(0) && size.times(safeBN(ctx.mid)).lt(TWAP_MIN_NOTIONAL)) {
        blockers.push("belowTwapMinNotional");
      }
    }
  }
  // scale：端点须为正且合法 tick（同价合法）、N≥2，真实子单均须满足 HL 最小金额。
  if (draft.tab === "scale") {
    const ladder = (ctx.calculateScaleLadder ?? computeScaleLadder)(
      {
        side: draft.side,
        startPrice: draft.scaleStartPrice,
        endPrice: draft.scaleEndPrice,
        totalOrders: draft.scaleTotalOrders,
        sizeSkew: draft.scaleSizeSkew,
        totalSize: resolveOrderSize(draft, ctx),
      },
      ctx.market,
    );
    if (ladder.invalidFields.includes("range")) blockers.push("invalidScaleRange");
    if (ladder.invalidFields.includes("orders")) blockers.push("invalidScaleOrders");
    if (ladder.invalidFields.includes("sizeSkew")) blockers.push("invalidScaleSizeSkew");
    if (ladder.invalidFields.includes("totalSize") && !blockers.includes("missingSize")) {
      blockers.push("missingSize");
    }
    if (ladder.belowMinNotional) blockers.push("belowScaleMinNotional");
  }
  // Trailing Stop：回撤必填且必须能落到 wire 的 pct / px 两支之一；激活价可选但勾了就必须合法。
  // 官方客户端对空回撤不拦（Place Order 仍 enabled），我方按 AC 明确阻断并给出原因，不照抄。
  if (isTrailingStop(draft.tab)) {
    if (draft.trailingRetracement === "") blockers.push("missingTrailingRetracement");
    else if (
      resolveTrailingRetracement({
        value: draft.trailingRetracement,
        unit: draft.trailingRetracementUnit,
      }) === null
    ) {
      blockers.push("invalidTrailingRetracement");
    }
    if (draft.trailingActivationEnabled) {
      if (draft.trailingActivationPrice === "") blockers.push("missingTrailingActivationPrice");
      else if (!ctx.market.isValidPriceTick(draft.trailingActivationPrice)) {
        blockers.push("invalidTrailingActivationPrice");
      }
    }
  }
  if (
    draft.orderBasis === "size" &&
    draft.sizeInput !== "" &&
    !ctx.market.isValidSizeLot(draft.sizeInput)
  ) {
    blockers.push("invalidSizeLot");
  }
  if (needsLimitPrice(draft.tab)) {
    if (draft.price === "") blockers.push("missingPrice");
    else if (!ctx.market.isValidPriceTick(draft.price)) blockers.push("invalidPrice");
  }
  // ALO 只能作为 resting order；买价触及 ask、卖价触及 bid 都会立即成交，确认前就地拦截。
  // https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
  if (
    draft.tab === "limit" &&
    draft.tif === "Alo" &&
    draft.price !== "" &&
    ctx.market.isValidPriceTick(draft.price)
  ) {
    const crossed = postOnlyCrossedSide({ side: draft.side, price: draft.price, bbo: ctx.bbo });
    if (crossed === "ask") blockers.push("postOnlyCrossesAsk");
    if (crossed === "bid") blockers.push("postOnlyCrossesBid");
  }
  if (needsTriggerPrice(draft.tab)) {
    if (draft.triggerPrice === "") blockers.push("missingTrigger");
    else if (!ctx.market.isValidPriceTick(draft.triggerPrice)) blockers.push("invalidTrigger");
  }
  // 条件单方向防御（按 draft.side）：触发价已越 mark 的错方向会立即触发成意外成交。
  // 触发价非法时不重复报（已 invalidTrigger）；mark 缺失由谓词 degrade 放行。
  if (
    triggerSpec(draft.tab) !== null &&
    draft.triggerPrice !== "" &&
    ctx.market.isValidPriceTick(draft.triggerPrice) &&
    !triggerDirectionValid(draft.tab, draft.side, draft.triggerPrice, ctx.mark)
  ) {
    blockers.push("invalidTriggerDirection");
  }
  if (draft.tab === "market" && ctx.mid === undefined) blockers.push("missingMid");
  if (draft.tab === "chase" && ctx.chase) {
    const boundary = ctx.chase.boundaryFor(draft.side);
    blockers.push(
      ...assessChaseStart({
        market: ctx.market,
        side: draft.side,
        size: resolveOrderSize(draft, ctx),
        reduceOnly: draft.reduceOnly,
        boundary,
        activeCount: ctx.chase.activeCount,
        hasActiveFor: ctx.chase.hasActiveFor,
      }).blockers,
    );
  }
  // 普通 Market / Limit 只在权威 capacity 已到且价格/数量输入有效时判定超量。
  // resolved size 与 Max 共用现有解析；Limit 保留被动价格换算，严格 > 才拦截。
  // 服务端 Max 含 margin tier 封顶：超 Max 时再比「可用额 × 杠杆」可开量分原因——也超 = 保证金不足，
  // 没超 = 被当前杠杆档位封住（SIGLA-724）。
  if (
    (draft.tab === "market" ||
      draft.tab === "limit" ||
      draft.tab === "chase" ||
      draft.tab === "scale" ||
      draft.tab === "twap" ||
      isTrailingStop(draft.tab)) &&
    !draft.reduceOnly &&
    ctx.capacity !== undefined &&
    hasOrderSizeInput(draft) &&
    !blockers.includes("missingPrice") &&
    !blockers.includes("invalidPrice") &&
    !blockers.includes("invalidSizeLot") &&
    // 阶梯结构非法时参考价退回 mark，超量判定无意义；保持首条 = 阶梯结构主原因。
    !blockers.includes("invalidScaleRange") &&
    !blockers.includes("invalidScaleOrders") &&
    !blockers.includes("invalidScaleSizeSkew")
  ) {
    const size = safeBN(resolveOrderSize(draft, ctx));
    if (size.gt(draftMaxOrderSize(draft, ctx))) {
      const limitPrice = draftMaxReferencePrice(draft, ctx.market, ctx.calculateScaleReference);
      blockers.push(
        size.gt(ctx.capacity.leverageCapSizeFor(draft.side, limitPrice))
          ? "insufficientMargin"
          : "exceedsMaxPosition",
      );
    }
  }
  // reduce-only 超量（手填绕过滑杆）：>可减量的单会被 HL 拒或只成交到持仓量，官方前端同样拦
  // （`reduce.only.too.large` + 按钮禁用）。官方判据逐字：`Ke > je || 0 === je`
  // （Ke = size、je = 可减量）——`0 === je` 那支已在顶部 reduceOnlyExhausted 判过，这里只管越量。
  if (
    reduceOnlyMax !== null &&
    !reduceOnlyExhausted &&
    hasOrderSizeInput(draft) &&
    safeBN(resolveOrderSize(draft, ctx)).gt(reduceOnlyMax)
  ) {
    blockers.push("reduceOnlyTooLarge");
  }

  if (draft.tpsl.enabled) {
    if (draft.reduceOnly) blockers.push("attachedTpslReduceOnly");
    if (draft.tab !== "limit" && draft.tab !== "market") {
      blockers.push("attachedTpslUnsupportedTab");
    } else if (draft.tab === "market" && ctx.mid === undefined) {
      // missingMid 已经是主 blocker；行情未就绪时不重复报 TP/SL 结构错误。
    } else {
      const entry = attachedTpslEntryPrice(draft, ctx.mid);
      const size = resolveOrderSize(draft, ctx);
      const attached = buildAttachedTpsl(draft, ctx, entry, size);
      // 源输入是 pristine/sub-lot 的权威边界，不能从派生出的 0 反推用户已经填写。
      if (hasOrderSizeInput(draft) && size === "0") blockers.push("attachedTpslSizeTooSmall");
      // 填了但填错的腿不算「没填」：按腿各报各的，免得被同字段的 missing 盖住。
      for (const fault of attached.faults) {
        blockers.push(fault.kind === "tp" ? "invalidAttachedTp" : "invalidAttachedSl");
        if (fault.requirement !== undefined)
          attachedRequirements.set(fault.kind, fault.requirement);
      }
      if (attached.faults.length === 0 && attached.legs.length === 0) {
        blockers.push("missingAttachedTpsl");
      }
    }
  }

  const issues = blockers.map((blocker) => raiseIssue(blocker, draft, ctx, attachedRequirements));
  const canPreview = blockers.every((blocker) => !PERPS_ORDER_ISSUE_RULES[blocker].blocksPreview);
  if (blockers.length > 0) return { canSubmit: false, issues, canPreview, vars: null };
  return { canSubmit: true, issues, canPreview, vars: buildVars(draft, ctx) };
}
