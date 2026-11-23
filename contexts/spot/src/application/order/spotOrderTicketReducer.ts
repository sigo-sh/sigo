import {
  carryTwapRunningTimeDraft,
  createOrderTicketReducer,
  type AnyOrderTicketIntent,
  type OrderTicketDraft,
  type OrderTicketSizeUnit,
  type ResolvedBookLevel,
} from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  spotOrderDraftPatchForBookLevel,
  spotOrderDraftPatchForSizeRatio,
  type AssessSpotOrderContext,
  type SpotBookLevelFillContext,
  type SpotBookLevelFillIntent,
  type SpotOrderBasisTransitionContext,
  type SpotOrderDraft,
  type SpotOrderTypeTab,
} from "./SpotOrderAssessment";
import {
  acceptsSpotOrderPriceInput,
  acceptsSpotOrderQuoteInput,
  acceptsSpotOrderSizeInput,
  acceptsSpotScaleSizeSkewInput,
  acceptsSpotScaleTotalOrdersInput,
} from "./ticket/SpotOrderInputPolicy";

type SpotOrderBasis = SpotOrderDraft["orderBasis"];
type SpotTimeInForce = SpotOrderDraft["tif"];

export interface SpotOrderTicketPreferences {
  readonly orderType: SpotOrderTypeTab;
  readonly timeInForce: SpotTimeInForce;
  /** 数量框持久化单位（与永续共用一份偏好）。 */
  readonly sizeUnit: OrderTicketSizeUnit;
}

export function spotOrderBasisForSizeUnit(unit: OrderTicketSizeUnit): SpotOrderBasis {
  return unit === "base" ? "size" : "value";
}

export function sizeUnitForSpotOrderBasis(basis: SpotOrderBasis): OrderTicketSizeUnit {
  return basis === "size" ? "base" : "quote";
}

type ScaleLadderPatch = Partial<
  Pick<SpotOrderDraft, "scaleStartPrice" | "scaleEndPrice" | "scaleTotalOrders" | "scaleSizeSkew">
>;

type TwapSchedulePatch = Partial<
  Pick<
    SpotOrderDraft,
    "twapRunningDays" | "twapRunningHours" | "twapRunningMinutes" | "twapRandomize"
  >
>;

type TwapBoundsPatch = Partial<
  Pick<SpotOrderDraft, "twapTriggerPrice" | "twapMaxPrice" | "twapMinPrice">
>;

export type SpotOrderTicketExtensionIntent =
  | { readonly type: "editScaleLadder"; readonly patch: ScaleLadderPatch }
  | { readonly type: "editTwapSchedule"; readonly patch: TwapSchedulePatch }
  | { readonly type: "toggleTwapAdvanced"; readonly enabled: boolean }
  | { readonly type: "editTwapBounds"; readonly patch: TwapBoundsPatch }
  /** 焦点离开 Running Time 三格组：三格规范化进位（组内切焦不发）。 */
  | { readonly type: "carryTwapRunningTime" };

export type SpotOrderTicketIntent = AnyOrderTicketIntent<
  SpotOrderTypeTab,
  SpotOrderBasis,
  SpotTimeInForce,
  SpotBookLevelFillIntent,
  SpotOrderTicketPreferences,
  SpotOrderTicketExtensionIntent
>;

export interface SpotOrderTicketTransitionContext {
  readonly basis: SpotOrderBasisTransitionContext;
  readonly size: AssessSpotOrderContext;
  readonly book: SpotBookLevelFillContext;
}

export type SpotOrderTicketInputField =
  | "price"
  | "size"
  | "scaleStartPrice"
  | "scaleEndPrice"
  | "scaleTotalOrders"
  | "scaleSizeSkew"
  | "twapTriggerPrice"
  | "twapMaxPrice"
  | "twapMinPrice";

export type SpotOrderTicketInputRejectionCode =
  | "invalidPricePrecision"
  | "invalidSizePrecision"
  | "invalidScaleOrderCount"
  | "invalidScaleSizeSkew";

export interface SpotOrderTicketInputRejection {
  readonly code: SpotOrderTicketInputRejectionCode;
  readonly field: SpotOrderTicketInputField;
}

/** 输入期闸拒绝态（ADR-0140 决策 1，与 perps `PerpsOrderTicketDispatchOutcome` 同形不复用）。 */
export type SpotOrderTicketDispatchOutcome =
  | {
      readonly status: "accepted";
      readonly changed: boolean;
      /** 本次已接纳的输入字段；壳只用它清除同字段的拒绝反馈。 */
      readonly inputFields: ReadonlyArray<SpotOrderTicketInputField>;
    }
  | { readonly status: "rejected"; readonly rejection: SpotOrderTicketInputRejection };

interface SpotInputPolicyDecision {
  readonly inputFields: ReadonlyArray<SpotOrderTicketInputField>;
  readonly rejection?: SpotOrderTicketInputRejection;
}

function spotPriceInputDecision(
  market: SpotMarket,
  entries: ReadonlyArray<readonly [SpotOrderTicketInputField, string]>,
): SpotInputPolicyDecision {
  const invalid = entries.find(([, value]) => !acceptsSpotOrderPriceInput(market, value));
  return invalid === undefined
    ? { inputFields: entries.map(([field]) => field) }
    : {
        inputFields: entries.map(([field]) => field),
        rejection: { code: "invalidPricePrecision", field: invalid[0] },
      };
}

function spotInputPolicyDecision(
  draft: SpotOrderDraft,
  intent: SpotOrderTicketIntent,
  context: SpotOrderTicketTransitionContext | null,
): SpotInputPolicyDecision {
  if (context === null) return { inputFields: [] };
  const market = context.size.market;
  switch (intent.type) {
    case "enterPrice":
      return spotPriceInputDecision(market, [["price", intent.value]]);
    case "enterSize": {
      const accepted =
        draft.orderBasis === "size"
          ? acceptsSpotOrderSizeInput(market, intent.value)
          : acceptsSpotOrderQuoteInput(intent.value);
      if (accepted) {
        return { inputFields: ["size"] };
      }
      return {
        inputFields: ["size"],
        rejection: { code: "invalidSizePrecision", field: "size" },
      };
    }
    case "editScaleLadder": {
      const { scaleTotalOrders, scaleSizeSkew } = intent.patch;
      const prices = spotPriceInputDecision(market, [
        ...(intent.patch.scaleStartPrice === undefined
          ? []
          : [["scaleStartPrice", intent.patch.scaleStartPrice] as const]),
        ...(intent.patch.scaleEndPrice === undefined
          ? []
          : [["scaleEndPrice", intent.patch.scaleEndPrice] as const]),
      ]);
      const inputFields: SpotOrderTicketInputField[] = [...prices.inputFields];
      if (scaleTotalOrders !== undefined) inputFields.push("scaleTotalOrders");
      if (scaleSizeSkew !== undefined) inputFields.push("scaleSizeSkew");
      if (prices.rejection !== undefined) return { inputFields, rejection: prices.rejection };
      if (scaleTotalOrders !== undefined && !acceptsSpotScaleTotalOrdersInput(scaleTotalOrders)) {
        return {
          inputFields,
          rejection: { code: "invalidScaleOrderCount", field: "scaleTotalOrders" },
        };
      }
      if (scaleSizeSkew !== undefined && !acceptsSpotScaleSizeSkewInput(scaleSizeSkew)) {
        return {
          inputFields,
          rejection: { code: "invalidScaleSizeSkew", field: "scaleSizeSkew" },
        };
      }
      return { inputFields };
    }
    case "editTwapBounds":
      return spotPriceInputDecision(market, [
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

type SpotReducerState = SpotOrderDraft &
  OrderTicketDraft<SpotOrderTypeTab, SpotOrderBasis, SpotTimeInForce>;

const SIZE_BASES: ReadonlyArray<SpotOrderBasis> = ["size", "value"];

function toReducerState(draft: SpotOrderDraft): SpotReducerState {
  return {
    ...draft,
    sizeInputs: { size: draft.sizeInput, value: draft.valueInput },
    timeInForce: draft.orderType === "scale" ? draft.scaleTif : draft.tif,
  };
}

function toSpotOrderDraft(state: SpotReducerState): SpotOrderDraft {
  const { sizeInputs, timeInForce, ...draft } = state;
  return {
    ...draft,
    sizeInput: sizeInputs.size,
    valueInput: sizeInputs.value,
    ...(state.orderType === "scale" ? { scaleTif: timeInForce } : { tif: timeInForce }),
  };
}

function isExtensionIntent(
  intent: SpotOrderTicketIntent,
): intent is SpotOrderTicketExtensionIntent {
  return (
    intent.type === "editScaleLadder" ||
    intent.type === "editTwapSchedule" ||
    intent.type === "toggleTwapAdvanced" ||
    intent.type === "editTwapBounds" ||
    intent.type === "carryTwapRunningTime"
  );
}

function reduceExtension(
  state: SpotReducerState,
  intent: SpotOrderTicketExtensionIntent,
): SpotReducerState {
  switch (intent.type) {
    case "editScaleLadder":
      return { ...state, ...intent.patch };
    case "editTwapSchedule":
      return { ...state, ...intent.patch };
    case "toggleTwapAdvanced":
      return { ...state, twapAdvancedEnabled: intent.enabled };
    case "editTwapBounds":
      return { ...state, ...intent.patch };
    case "carryTwapRunningTime":
      return carryTwapRunningTimeDraft(state);
  }
}

function inputValueForBasis(patch: Partial<SpotOrderDraft>, basis: SpotOrderBasis): string | null {
  return basis === "size" ? (patch.sizeInput ?? null) : (patch.valueInput ?? null);
}

function resolveBookLevel(
  state: SpotReducerState,
  context: SpotBookLevelFillContext,
  intent: SpotBookLevelFillIntent,
): ResolvedBookLevel<SpotOrderBasis> | null {
  const patch = spotOrderDraftPatchForBookLevel(toSpotOrderDraft(state), context, intent);
  if (patch === null) return null;
  const basis = patch.orderBasis;
  return {
    price: patch.price ?? state.price,
    ...(basis === undefined
      ? {}
      : { size: { basis, value: inputValueForBasis(patch, basis) ?? "" } }),
  };
}

function clearOrderInputs(state: SpotReducerState): SpotReducerState {
  return {
    ...state,
    price: "",
    sizeInputs: { size: "", value: "" },
  };
}

function clearTwapBounds(state: SpotReducerState): SpotReducerState {
  return {
    ...state,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
  };
}

function clearAfterSubmit(state: SpotReducerState): SpotReducerState {
  return {
    ...clearTwapBounds(clearOrderInputs(state)),
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
  };
}

/**
 * 切市场时的草稿重置（SIGLA-491）——价 / 量与旧市场的报价量级、szDecimals 绑定，换币后原值
 * 一律作废；只留下与市场无关的偏好（side / 订单类型 / 计量基准 / TIF / TWAP Running Time 与 Randomize）。与 perps 的
 * `resetPerpsOrderTicketForMarket` 同一口径：可执行输入原子清空，不做部分保留。
 */
/** 下单草稿的初态——重置口径的单一真相源，store 与切市场重置都从这里取值。 */
export const INITIAL_SPOT_ORDER_DRAFT: SpotOrderDraft = {
  side: "buy",
  orderType: "market",
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  price: "",
  tif: "Gtc",
  scaleTif: "Gtc",
  scaleStartPrice: "",
  scaleEndPrice: "",
  scaleTotalOrders: "",
  scaleSizeSkew: "1",
  // 与官方同默认 `""/""/"30"`：切到 TWAP 不填时长也能直接下 30 分钟单（ADR-0154）。
  twapRunningDays: "",
  twapRunningHours: "",
  twapRunningMinutes: "30",
  twapRandomize: false,
  twapAdvancedEnabled: false,
  twapTriggerPrice: "",
  twapMaxPrice: "",
  twapMinPrice: "",
};

/** 只有 Limit 吃 mid 默认价（SIGLA-1105）；Chase / Scale / TWAP / Market 不预填。 */
export function spotOrderTypeWantsDefaultPrice(orderType: SpotOrderTypeTab): boolean {
  return orderType === "limit";
}

export function resetSpotOrderTicketForMarket(draft: SpotOrderDraft): SpotOrderDraft {
  const initial = INITIAL_SPOT_ORDER_DRAFT;
  return {
    ...draft,
    sizeInput: initial.sizeInput,
    valueInput: initial.valueInput,
    price: initial.price,
    scaleStartPrice: initial.scaleStartPrice,
    scaleEndPrice: initial.scaleEndPrice,
    scaleTotalOrders: initial.scaleTotalOrders,
    scaleSizeSkew: initial.scaleSizeSkew,
    // TWAP Running Time 三格与 Randomize 是跨 market 偏好（同官方），沿用 draft。
    twapAdvancedEnabled: initial.twapAdvancedEnabled,
    twapTriggerPrice: initial.twapTriggerPrice,
    twapMaxPrice: initial.twapMaxPrice,
    twapMinPrice: initial.twapMinPrice,
  };
}

export interface SpotOrderTicketReduction {
  readonly draft: SpotOrderDraft;
  readonly outcome: SpotOrderTicketDispatchOutcome;
}

export function reduceSpotOrderTicket(
  draft: SpotOrderDraft,
  intent: SpotOrderTicketIntent,
  context: SpotOrderTicketTransitionContext | null,
): SpotOrderDraft {
  return reduceSpotOrderTicketWithOutcome(draft, intent, context).draft;
}

export function reduceSpotOrderTicketWithOutcome(
  draft: SpotOrderDraft,
  intent: SpotOrderTicketIntent,
  context: SpotOrderTicketTransitionContext | null,
): SpotOrderTicketReduction {
  const inputDecision = spotInputPolicyDecision(draft, intent, context);
  if (inputDecision.rejection !== undefined) {
    return { draft, outcome: { status: "rejected", rejection: inputDecision.rejection } };
  }
  const reducer = createOrderTicketReducer<
    SpotReducerState,
    SpotOrderTypeTab,
    SpotOrderBasis,
    SpotTimeInForce,
    SpotBookLevelFillIntent,
    SpotOrderTicketPreferences,
    SpotOrderTicketExtensionIntent
  >({
    sizeBases: SIZE_BASES,
    resolveSizeBasisInput: () => "",
    resolveSizeRatio: (state, ratio) => {
      if (context === null) return null;
      const patch = spotOrderDraftPatchForSizeRatio(toSpotOrderDraft(state), context.size, ratio);
      const value = inputValueForBasis(patch, state.orderBasis);
      return value === null ? null : { basis: state.orderBasis, value };
    },
    resolveBookLevel: (state, level) =>
      context === null ? null : resolveBookLevel(state, context.book, level),
    resolveTimeInForceForOrderType: (state, orderType) =>
      orderType === "scale" ? state.scaleTif : state.tif,
    limitOrderTypeFor: (orderType) => (orderType === "market" ? "limit" : orderType),
    restorePreferences: (state, preferences) =>
      state.orderType === preferences.orderType &&
      state.tif === preferences.timeInForce &&
      state.scaleTif === preferences.timeInForce &&
      state.timeInForce === preferences.timeInForce
        ? state
        : {
            ...state,
            orderType: preferences.orderType,
            tif: preferences.timeInForce,
            scaleTif: preferences.timeInForce,
            timeInForce: preferences.timeInForce,
          },
    restoreSizeBasis: (_state, preferences) => spotOrderBasisForSizeUnit(preferences.sizeUnit),
    clearAfterSubmit,
    isExtensionIntent,
    reduceExtension,
    resetInvariants: [
      {
        shouldReset: (_current, transition) => transition.type === "switchOrderType",
        reset: clearOrderInputs,
      },
      {
        // 离开 TWAP 或关掉 Advanced：隐藏值作废，与 perps 同口径。
        shouldReset: (current, transition, next) =>
          (current.orderType === "twap" && next.orderType !== "twap") ||
          (transition.type === "toggleTwapAdvanced" && !transition.enabled),
        reset: clearTwapBounds,
      },
    ],
  });

  const current = toReducerState(draft);
  const reduced = reducer(current, intent);
  const next =
    intent.type === "switchOrderType" &&
    reduced.price === "" &&
    spotOrderTypeWantsDefaultPrice(reduced.orderType) &&
    context?.basis.mid !== undefined
      ? // 切入 Limit 时自动回填的限价也是「输入回填」，与写路径共用同一个门（ADR-0134 决策 1）。
        { ...reduced, price: context.size.market.roundToValidTick(context.basis.mid, reduced.side) }
      : reduced;
  const nextDraft = next === current ? draft : toSpotOrderDraft(next);
  return {
    draft: nextDraft,
    outcome: {
      status: "accepted",
      changed: nextDraft !== draft,
      inputFields: inputDecision.inputFields,
    },
  };
}

export function createSpotOrderTicketTransitionContext(input: {
  readonly market: SpotMarket;
  readonly availableBase: AssessSpotOrderContext["availableBase"];
  readonly availableQuote: AssessSpotOrderContext["availableQuote"];
  readonly maxSlippageBps: number;
  readonly mid?: string;
  readonly markPx?: string;
}): SpotOrderTicketTransitionContext {
  const size: AssessSpotOrderContext = {
    market: input.market,
    availableBase: input.availableBase,
    availableQuote: input.availableQuote,
    maxSlippageBps: input.maxSlippageBps,
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    ...(input.markPx !== undefined ? { markPx: input.markPx } : {}),
  };
  return {
    basis: {
      market: input.market,
      ...(input.mid !== undefined ? { mid: input.mid } : {}),
      ...(input.markPx !== undefined ? { markPx: input.markPx } : {}),
    },
    size,
    book: {
      market: input.market,
      availableBase: input.availableBase,
      availableQuote: input.availableQuote,
    },
  };
}
