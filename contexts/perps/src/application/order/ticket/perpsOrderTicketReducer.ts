import {
  carryTwapRunningTimeDraft,
  createOrderTicketReducer,
  type AnyOrderTicketIntent,
  type OrderTicketDraft,
  type OrderTicketSizeUnit,
  type ResolvedBookLevel,
} from "@sigla/trading-kernel";

import { acceptsTpslAmountInput, type TpslKind } from "../../../domain/calculators";
import { needsLimitPrice } from "../../../domain/calculators/orderDraftSelectors";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type {
  OrderBasis,
  OrderDraft,
  OrderTypeTab,
  TifSelection,
  TpslAmountUnit,
} from "../../../domain/value-objects/orderDraftTypes";
import {
  orderDraftPatchForBookLevel,
  orderDraftPatchForSizeRatio,
  type BookLevelFillContext,
  type BookLevelFillIntent,
  type OrderBasisTransitionContext,
  type OrderSizeContext,
} from "../submit/OrderSubmission";
import {
  acceptsOrderPriceInput,
  acceptsOrderQuoteInput,
  acceptsOrderScaleSizeSkewInput,
  acceptsOrderScaleTotalOrdersInput,
  acceptsOrderSizeInput,
} from "./OrderInputPolicy";
import { changeTpslUnit, clearTpslLegs, editTpslLeg, followParentOrder } from "./tpslBinding";

export interface PerpsOrderTicketPreferences {
  readonly orderType: OrderTypeTab;
  readonly timeInForce: TifSelection;
  readonly reduceOnly: boolean;
  /** 数量框持久化单位；`margin` 档只活在草稿里。 */
  readonly sizeUnit: OrderTicketSizeUnit;
  readonly attachedTpslEnabled: boolean;
  readonly twapAdvancedEnabled: boolean;
  readonly tpslAmountUnit: TpslAmountUnit;
}

type ScaleLadderPatch = Partial<
  Pick<OrderDraft, "scaleStartPrice" | "scaleEndPrice" | "scaleTotalOrders" | "scaleSizeSkew">
>;

type TwapSchedulePatch = Partial<
  Pick<OrderDraft, "twapRunningDays" | "twapRunningHours" | "twapRunningMinutes" | "twapRandomize">
>;

type TwapBoundsPatch = Partial<
  Pick<OrderDraft, "twapTriggerPrice" | "twapMaxPrice" | "twapMinPrice">
>;

type TrailingStopPatch = Partial<
  Pick<
    OrderDraft,
    | "trailingRetracement"
    | "trailingRetracementUnit"
    | "trailingActivationEnabled"
    | "trailingActivationPrice"
  >
>;

export type PerpsOrderTicketExtensionIntent =
  | { readonly type: "toggleReduceOnly"; readonly enabled: boolean }
  | { readonly type: "toggleAttachedTpsl"; readonly enabled: boolean }
  /** 编辑附带 TP/SL 一腿的触发价或 gain/loss；对端由 ticket 按入场参考价换算回填。 */
  | {
      readonly type: "editTpslLeg";
      readonly kind: TpslKind;
      readonly field: "price" | "amount";
      readonly value: string;
    }
  /** 切 gain/loss 的 %/$ 单位：按当前触发价重算两腿金额。 */
  | { readonly type: "setTpslUnit"; readonly unit: TpslAmountUnit }
  | { readonly type: "enterTriggerPrice"; readonly value: string }
  | { readonly type: "editScaleLadder"; readonly patch: ScaleLadderPatch }
  | { readonly type: "editTwapSchedule"; readonly patch: TwapSchedulePatch }
  /** 焦点离开 Running Time 三格组：三格规范化进位（组内切焦不发）。 */
  | { readonly type: "carryTwapRunningTime" }
  | { readonly type: "toggleTwapAdvanced"; readonly enabled: boolean }
  | { readonly type: "editTwapBounds"; readonly patch: TwapBoundsPatch }
  | { readonly type: "editTrailingStop"; readonly patch: TrailingStopPatch };

export type PerpsOrderTicketIntent = AnyOrderTicketIntent<
  OrderTypeTab,
  OrderBasis,
  TifSelection,
  BookLevelFillIntent,
  PerpsOrderTicketPreferences,
  PerpsOrderTicketExtensionIntent
>;

export interface PerpsOrderTicketTransitionContext {
  readonly basis: OrderBasisTransitionContext | null;
  readonly size: OrderSizeContext;
  readonly book: BookLevelFillContext;
}

export type PerpsOrderTicketInputField =
  | "price"
  | "size"
  | "triggerPrice"
  | "attachedTpsl"
  | "scaleStartPrice"
  | "scaleEndPrice"
  | "scaleTotalOrders"
  | "scaleSizeSkew"
  | "twapTriggerPrice"
  | "twapMaxPrice"
  | "twapMinPrice"
  | "trailingActivationPrice";

export type PerpsOrderTicketInputRejectionCode =
  | "invalidPricePrecision"
  | "invalidSizePrecision"
  | "invalidTpslAmount"
  | "invalidScaleOrderCount"
  | "invalidScaleSizeSkew";

export interface PerpsOrderTicketInputRejection {
  readonly code: PerpsOrderTicketInputRejectionCode;
  readonly field: PerpsOrderTicketInputField;
}

export type PerpsOrderTicketDispatchOutcome =
  | {
      readonly status: "accepted";
      readonly changed: boolean;
      /** 本次已接纳的输入字段；壳只用它清除同字段的拒绝反馈。 */
      readonly inputFields: ReadonlyArray<PerpsOrderTicketInputField>;
    }
  | { readonly status: "rejected"; readonly rejection: PerpsOrderTicketInputRejection };

export interface PerpsOrderTicketReduction {
  readonly draft: OrderDraft;
  readonly outcome: PerpsOrderTicketDispatchOutcome;
}

interface PerpsReducerState
  extends OrderDraft, OrderTicketDraft<OrderTypeTab, OrderBasis, TifSelection> {}

const SIZE_BASES: ReadonlyArray<OrderBasis> = ["size", "value", "margin"];
const EXTENSION_TYPES: ReadonlySet<PerpsOrderTicketExtensionIntent["type"]> = new Set<
  PerpsOrderTicketExtensionIntent["type"]
>([
  "toggleReduceOnly",
  "toggleAttachedTpsl",
  "editTpslLeg",
  "setTpslUnit",
  "enterTriggerPrice",
  "editScaleLadder",
  "editTwapSchedule",
  "carryTwapRunningTime",
  "toggleTwapAdvanced",
  "editTwapBounds",
  "editTrailingStop",
]);

export function orderBasisForSizeUnit(unit: OrderTicketSizeUnit): OrderBasis {
  return unit === "base" ? "size" : "value";
}

/** `margin` 档不进偏好：返回 null。 */
export function sizeUnitForOrderBasis(basis: OrderBasis): OrderTicketSizeUnit | null {
  if (basis === "size") return "base";
  if (basis === "value") return "quote";
  return null;
}

function toReducerState(draft: OrderDraft): PerpsReducerState {
  return {
    ...draft,
    orderType: draft.tab,
    sizeInputs: {
      size: draft.sizeInput,
      value: draft.valueInput,
      margin: draft.marginInput,
    },
    timeInForce: draft.tif,
  };
}

function toOrderDraft(state: PerpsReducerState): OrderDraft {
  const { orderType, sizeInputs, timeInForce, ...draft } = state;
  return {
    ...draft,
    tab: orderType,
    sizeInput: sizeInputs.size,
    valueInput: sizeInputs.value,
    marginInput: sizeInputs.margin,
    tif: timeInForce,
  };
}

function isExtensionIntent(
  intent: PerpsOrderTicketIntent,
): intent is PerpsOrderTicketExtensionIntent {
  return EXTENSION_TYPES.has(intent.type as PerpsOrderTicketExtensionIntent["type"]);
}

function withTpslUnit(
  state: PerpsReducerState,
  unit: TpslAmountUnit,
  context: PerpsOrderTicketTransitionContext | null,
): PerpsReducerState {
  const tpsl = changeTpslUnit(toOrderDraft(state), unit, context?.size ?? null);
  return tpsl === state.tpsl ? state : { ...state, tpsl };
}

/** 偏好恢复进草稿；与草稿已一致时原样返回，避免恢复回声制造无意义的草稿变化。 */
function restorePreferences(
  state: PerpsReducerState,
  preferences: PerpsOrderTicketPreferences,
  context: PerpsOrderTicketTransitionContext | null,
): PerpsReducerState {
  const unchanged =
    state.orderType === preferences.orderType &&
    state.timeInForce === preferences.timeInForce &&
    state.reduceOnly === preferences.reduceOnly &&
    state.tpsl.enabled === preferences.attachedTpslEnabled &&
    state.twapAdvancedEnabled === preferences.twapAdvancedEnabled;
  const restored = unchanged
    ? state
    : {
        ...state,
        orderType: preferences.orderType,
        timeInForce: preferences.timeInForce,
        reduceOnly: preferences.reduceOnly,
        tpsl: { ...state.tpsl, enabled: preferences.attachedTpslEnabled },
        twapAdvancedEnabled: preferences.twapAdvancedEnabled,
      };
  return withTpslUnit(restored, preferences.tpslAmountUnit, context);
}

function reduceExtension(
  state: PerpsReducerState,
  intent: PerpsOrderTicketExtensionIntent,
  context: PerpsOrderTicketTransitionContext | null,
): PerpsReducerState {
  switch (intent.type) {
    case "toggleReduceOnly":
      return { ...state, reduceOnly: intent.enabled };
    case "toggleAttachedTpsl":
      return { ...state, tpsl: { ...state.tpsl, enabled: intent.enabled } };
    case "editTpslLeg":
      return { ...state, tpsl: editTpslLeg(toOrderDraft(state), intent, context?.size ?? null) };
    case "setTpslUnit":
      return withTpslUnit(state, intent.unit, context);
    case "enterTriggerPrice":
      return { ...state, triggerPrice: intent.value };
    case "editScaleLadder":
      return { ...state, ...intent.patch };
    case "editTwapSchedule":
      return { ...state, ...intent.patch };
    case "carryTwapRunningTime":
      return carryTwapRunningTimeDraft(state);
    case "toggleTwapAdvanced":
      return { ...state, twapAdvancedEnabled: intent.enabled };
    case "editTwapBounds":
      return { ...state, ...intent.patch };
    case "editTrailingStop":
      return { ...state, ...intent.patch };
  }
}

function inputValueForBasis(patch: Partial<OrderDraft>, basis: OrderBasis): string | null {
  if (basis === "size") return patch.sizeInput ?? null;
  if (basis === "value") return patch.valueInput ?? null;
  return patch.marginInput ?? null;
}

function resolveBookLevel(
  state: PerpsReducerState,
  context: BookLevelFillContext,
  intent: BookLevelFillIntent,
): ResolvedBookLevel<OrderBasis> | null {
  const patch = orderDraftPatchForBookLevel(toOrderDraft(state), context, intent);
  if (patch === null) return null;
  const basis = patch.orderBasis;
  return {
    price: patch.price ?? state.price,
    ...(basis === undefined
      ? {}
      : { size: { basis, value: inputValueForBasis(patch, basis) ?? "" } }),
  };
}

/** 离开 Trailing Stop tab / 关掉激活价开关时清空激活价，避免隐藏输入被下一次提交带走。 */
function clearTrailingActivation(state: PerpsReducerState): PerpsReducerState {
  return { ...state, trailingActivationEnabled: false, trailingActivationPrice: "" };
}

function clearAfterSubmit(state: PerpsReducerState): PerpsReducerState {
  return {
    ...state,
    sizeInputs: { size: "", value: "", margin: "" },
    triggerPrice: "",
    // 附带 TP/SL 开关与单位是偏好，提交后保留；只清本单的腿。
    tpsl: clearTpslLegs(state.tpsl),
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    // Advanced Settings 勾选态是偏好，提交 / 切 market 后保留；只清本单的三个价格。
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    trailingRetracement: "",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
  };
}

/** market 是可执行草稿的生命周期边界；只保留明确允许跨 market 的交互偏好。 */
export function resetPerpsOrderTicketForMarket(draft: OrderDraft): OrderDraft {
  return {
    ...draft,
    sizeInput: "",
    valueInput: "",
    marginInput: "",
    price: "",
    triggerPrice: "",
    // 附带 TP/SL 开关与金额单位是偏好（跨 market 保留）；腿属于旧 market，清空。
    tpsl: clearTpslLegs(draft.tpsl),
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    // TWAP Running Time 三格与 Randomize 是跨 market 偏好（同官方），沿用 draft。
    // Advanced Settings 勾选态是偏好，提交 / 切 market 后保留；只清本单的三个价格。
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    trailingRetracement: "",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
  };
}

interface InputPolicyDecision {
  readonly inputFields: ReadonlyArray<PerpsOrderTicketInputField>;
  readonly rejection?: PerpsOrderTicketInputRejection;
}

function priceInputDecision(
  market: PerpMarket,
  entries: ReadonlyArray<readonly [PerpsOrderTicketInputField, string]>,
): InputPolicyDecision {
  const invalid = entries.find(([, value]) => !acceptsOrderPriceInput(market, value));
  return invalid === undefined
    ? { inputFields: entries.map(([field]) => field) }
    : {
        inputFields: entries.map(([field]) => field),
        rejection: { code: "invalidPricePrecision", field: invalid[0] },
      };
}

/** 输入精度属于 Order Ticket interface；壳只消费 typed outcome，不再预先调用 policy。 */
function inputPolicyDecision(
  draft: OrderDraft,
  intent: PerpsOrderTicketIntent,
  context: PerpsOrderTicketTransitionContext | null,
): InputPolicyDecision {
  if (context === null) return { inputFields: [] };
  const market = context.size.market;
  switch (intent.type) {
    case "enterPrice":
      return priceInputDecision(market, [["price", intent.value]]);
    case "enterTriggerPrice":
      return priceInputDecision(market, [["triggerPrice", intent.value]]);
    case "enterSize": {
      const accepted =
        draft.orderBasis === "size"
          ? acceptsOrderSizeInput(market, intent.value)
          : acceptsOrderQuoteInput(intent.value);
      if (accepted) {
        return { inputFields: ["size"] };
      }
      return {
        inputFields: ["size"],
        rejection: { code: "invalidSizePrecision", field: "size" },
      };
    }
    case "editTpslLeg":
      // gain/loss 回填的触发价已过协议量化门；键入的触发价走价格门，键入的 gain/loss 走金额门。
      if (intent.field === "price") {
        return priceInputDecision(market, [["attachedTpsl", intent.value]]);
      }
      return acceptsTpslAmountInput(intent.value, draft.tpsl.amountUnit)
        ? { inputFields: ["attachedTpsl"] }
        : {
            inputFields: ["attachedTpsl"],
            rejection: { code: "invalidTpslAmount", field: "attachedTpsl" },
          };
    case "editScaleLadder": {
      const { scaleTotalOrders, scaleSizeSkew } = intent.patch;
      const prices = priceInputDecision(market, [
        ...(intent.patch.scaleStartPrice === undefined
          ? []
          : [["scaleStartPrice", intent.patch.scaleStartPrice] as const]),
        ...(intent.patch.scaleEndPrice === undefined
          ? []
          : [["scaleEndPrice", intent.patch.scaleEndPrice] as const]),
      ]);
      const inputFields: PerpsOrderTicketInputField[] = [...prices.inputFields];
      if (scaleTotalOrders !== undefined) inputFields.push("scaleTotalOrders");
      if (scaleSizeSkew !== undefined) inputFields.push("scaleSizeSkew");
      if (prices.rejection !== undefined) return { inputFields, rejection: prices.rejection };
      if (scaleTotalOrders !== undefined && !acceptsOrderScaleTotalOrdersInput(scaleTotalOrders)) {
        return {
          inputFields,
          rejection: { code: "invalidScaleOrderCount", field: "scaleTotalOrders" },
        };
      }
      if (scaleSizeSkew !== undefined && !acceptsOrderScaleSizeSkewInput(scaleSizeSkew)) {
        return {
          inputFields,
          rejection: { code: "invalidScaleSizeSkew", field: "scaleSizeSkew" },
        };
      }
      return { inputFields };
    }
    case "editTrailingStop":
      return priceInputDecision(market, [
        ...(intent.patch.trailingActivationPrice === undefined
          ? []
          : [["trailingActivationPrice", intent.patch.trailingActivationPrice] as const]),
      ]);
    case "editTwapBounds":
      return priceInputDecision(market, [
        ...(intent.patch.twapTriggerPrice === undefined
          ? []
          : [["twapTriggerPrice", intent.patch.twapTriggerPrice] as const]),
        ...(intent.patch.twapMaxPrice === undefined
          ? []
          : [["twapMaxPrice", intent.patch.twapMaxPrice] as const]),
        ...(intent.patch.twapMinPrice === undefined
          ? []
          : [["twapMinPrice", intent.patch.twapMinPrice] as const]),
      ]);
    default:
      return { inputFields: [] };
  }
}

export function reducePerpsOrderTicket(
  draft: OrderDraft,
  intent: PerpsOrderTicketIntent,
  context: PerpsOrderTicketTransitionContext | null,
): OrderDraft {
  return reducePerpsOrderTicketWithOutcome(draft, intent, context).draft;
}

export function reducePerpsOrderTicketWithOutcome(
  draft: OrderDraft,
  intent: PerpsOrderTicketIntent,
  context: PerpsOrderTicketTransitionContext | null,
): PerpsOrderTicketReduction {
  const inputDecision = inputPolicyDecision(draft, intent, context);
  if (inputDecision.rejection !== undefined) {
    return {
      draft,
      outcome: { status: "rejected", rejection: inputDecision.rejection },
    };
  }
  const reducer = createOrderTicketReducer<
    PerpsReducerState,
    OrderTypeTab,
    OrderBasis,
    TifSelection,
    BookLevelFillIntent,
    PerpsOrderTicketPreferences,
    PerpsOrderTicketExtensionIntent
  >({
    sizeBases: SIZE_BASES,
    resolveSizeBasisInput: () => "",
    resolveSizeRatio: (state, ratio) => {
      if (context === null) return null;
      const patch = orderDraftPatchForSizeRatio(toOrderDraft(state), context.size, ratio);
      const value = inputValueForBasis(patch, state.orderBasis);
      if (value === null) return null;
      return {
        basis: state.orderBasis,
        value,
      };
    },
    resolveBookLevel: (state, level) =>
      context === null ? null : resolveBookLevel(state, context.book, level),
    resolveTimeInForceForOrderType: (state) => state.timeInForce,
    limitOrderTypeFor: (orderType) =>
      orderType === "market" ? "limit" : orderType === "stopMarket" ? "stopLimit" : orderType,
    restorePreferences: (state, preferences) => restorePreferences(state, preferences, context),
    restoreSizeBasis: (state, preferences) =>
      state.orderBasis === "margin" ? null : orderBasisForSizeUnit(preferences.sizeUnit),
    clearAfterSubmit,
    isExtensionIntent,
    reduceExtension: (state, intent) => reduceExtension(state, intent, context),
    resetInvariants: [
      {
        shouldReset: (current, intent, next) =>
          (current.orderType === "trailingStop" && next.orderType !== "trailingStop") ||
          (intent.type === "editTrailingStop" && intent.patch.trailingActivationEnabled === false),
        reset: clearTrailingActivation,
      },
    ],
    exclusiveInvariants: [
      {
        left: {
          isEnabled: (state) => state.reduceOnly,
          setEnabled: (state, enabled) => ({ ...state, reduceOnly: enabled }),
        },
        right: {
          isEnabled: (state) => state.tpsl.enabled,
          setEnabled: (state, enabled) => ({
            ...state,
            tpsl: { ...state.tpsl, enabled },
          }),
        },
        tieWinner: "right",
      },
    ],
  });

  const current = toReducerState(draft);
  const reduced = reducer(current, intent);
  const next =
    intent.type === "switchOrderType" &&
    reduced.price === "" &&
    needsLimitPrice(reduced.orderType) &&
    context?.basis?.mid !== undefined
      ? // 切单型时自动回填的限价也是「输入回填」，与写路径共用同一个门（ADR-0134 决策 1）。
        { ...reduced, price: context.size.market.roundToValidTick(context.basis.mid, reduced.side) }
      : reduced;
  const nextDraft =
    next === current ? draft : withTpslFollowingParent(draft, toOrderDraft(next), intent, context);
  return {
    draft: nextDraft,
    outcome: {
      status: "accepted",
      changed: nextDraft !== draft,
      inputFields: inputDecision.inputFields,
    },
  };
}

/** 随单 TP/SL 草稿跟随父单 side / size 联动；改限价不触发（官方不重算）。 */
function withTpslFollowingParent(
  prev: OrderDraft,
  next: OrderDraft,
  intent: PerpsOrderTicketIntent,
  context: PerpsOrderTicketTransitionContext | null,
): OrderDraft {
  if (intent.type === "enterPrice") return next;
  const tpsl = followParentOrder(prev, next, context?.size ?? null);
  return tpsl === next.tpsl ? next : { ...next, tpsl };
}

export interface PerpsOrderTicketContextInput {
  readonly canUseTradingMode: boolean;
  readonly market: PerpMarket;
  readonly leverage: number;
  readonly marginMode: OrderSizeContext["marginMode"];
  readonly account?: AccountSummary;
  readonly capacity?: TradeCapacity;
  readonly mid?: string;
  readonly mark?: string;
  /** HIP-3 市场的持仓（SIGLA-1310）：% 预设 / reduce-only 可减量与显示侧同源。 */
  readonly dexPosition?: Position;
  /** 持仓读侧非 fresh（SIG-183）：意图换算与显示侧同按「未知」处理，不读陈旧仓位。 */
  readonly positionUnknown?: boolean;
}

export function createPerpsOrderTicketTransitionContext(
  input: PerpsOrderTicketContextInput,
): PerpsOrderTicketTransitionContext {
  const shared = {
    market: input.market,
    leverage: input.leverage,
    marginMode: input.marginMode,
    canUseTradingMode: input.canUseTradingMode,
    ...(input.account ? { account: input.account } : {}),
    ...(input.capacity ? { capacity: input.capacity } : {}),
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    ...(input.mark !== undefined ? { mark: input.mark } : {}),
    ...(input.dexPosition ? { dexPosition: input.dexPosition } : {}),
    ...(input.positionUnknown ? { positionUnknown: true } : {}),
  };
  return {
    basis: shared,
    size: shared,
    book: {
      market: input.market,
      ...(input.account ? { account: input.account } : {}),
      ...(input.capacity ? { capacity: input.capacity } : {}),
    },
  };
}
