import BigNumber from "bignumber.js";

import { floorHlSizeToLot, safeBN } from "@sigla/shared-kernel";
import {
  createOrderTicketReducer,
  type AnyOrderTicketIntent,
  type OrderTicketDraft,
  type ResolvedBookLevel,
} from "@sigla/trading-kernel";

import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import {
  outcomeMaxOrderSize,
  resolveOutcomeOrderSize,
  type AssessOutcomeOrderContext,
  type OutcomeOrderDraft,
  type OutcomeOrderType,
  type OutcomeTimeInForce,
} from "./OutcomeOrderAssessment";

type OutcomeOrderBasis = OutcomeOrderDraft["orderBasis"];

/** 盘口逐列点击意图，与 widget `onLevelClick` 同形（同 spot `SpotBookLevelFillIntent`）。 */
export interface OutcomeBookLevelFillIntent {
  readonly level: { readonly px: string; readonly total: string };
  readonly side: "bid" | "ask";
  readonly column: "price" | "size" | "total";
  readonly unit: "base" | "quote";
}

/** 持久化偏好：仅 TIF（与 perps / spot 同一份 trade-settings）；订单类型默认值各 context 自管。 */
export interface OutcomeOrderTicketPreferences {
  readonly timeInForce: OutcomeTimeInForce;
}

export type OutcomeOrderTicketExtensionIntent = {
  readonly type: "chooseOutcomeSide";
  readonly outcomeSide: OutcomeSide;
};

export type OutcomeOrderTicketIntent = AnyOrderTicketIntent<
  OutcomeOrderType,
  OutcomeOrderBasis,
  OutcomeTimeInForce,
  OutcomeBookLevelFillIntent,
  OutcomeOrderTicketPreferences,
  OutcomeOrderTicketExtensionIntent
>;

export type OutcomeOrderTicketTransitionContext = AssessOutcomeOrderContext;

type OutcomeReducerState = OutcomeOrderDraft &
  OrderTicketDraft<OutcomeOrderType, OutcomeOrderBasis, OutcomeTimeInForce>;

const SIZE_BASES: ReadonlyArray<OutcomeOrderBasis> = ["size", "value"];

function toReducerState(draft: OutcomeOrderDraft): OutcomeReducerState {
  return {
    ...draft,
    sizeInputs: { size: draft.sizeInput, value: draft.valueInput },
    timeInForce: draft.tif,
  };
}

function toOutcomeOrderDraft(state: OutcomeReducerState): OutcomeOrderDraft {
  const { sizeInputs, timeInForce, ...draft } = state;
  return { ...draft, tif: timeInForce, sizeInput: sizeInputs.size, valueInput: sizeInputs.value };
}

function emptyInputs(state: OutcomeReducerState): OutcomeReducerState {
  return { ...state, sizeInputs: { size: "", value: "" } };
}

function clearAfterSubmit(state: OutcomeReducerState): OutcomeReducerState {
  return { ...emptyInputs(state), price: "" };
}

/**
 * 计价口径由「订单类型 × 方向」唯一决定（jojo 稿 09-29）：市价买按金额（quoteToken），
 * 其余（限价 / 市价卖）按份额。单独的 `switchSizeBasis` 与规则冲突时会被纠回。
 */
function outcomeOrderBasisFor(
  orderType: OutcomeOrderType,
  side: OutcomeOrderDraft["side"],
): OutcomeOrderBasis {
  return orderType === "market" && side === "buy" ? "value" : "size";
}

function referencePrice(state: OutcomeReducerState, context: AssessOutcomeOrderContext) {
  return state.orderType === "limit" ? state.price : (context.mid ?? "");
}

function formatSizeInput(
  state: OutcomeReducerState,
  context: AssessOutcomeOrderContext,
): string | null {
  const size = resolveOutcomeOrderSize(toOutcomeOrderDraft(state), context);
  if (size === "") return null;
  try {
    return context.market.formatSize(size);
  } catch {
    return null;
  }
}

function resolveBasisInput(
  state: OutcomeReducerState,
  context: AssessOutcomeOrderContext,
  basis: OutcomeOrderBasis,
): string | null {
  const current = state.sizeInputs[state.orderBasis];
  if (current === "") return "";
  const size = formatSizeInput(state, context);
  if (size === null) return null;
  if (basis === "size") return size;
  const price = new BigNumber(referencePrice(state, context));
  if (!price.isFinite() || price.lte(0)) return null;
  return new BigNumber(size).times(price).toFixed();
}

function resolveRatioInput(
  state: OutcomeReducerState,
  context: AssessOutcomeOrderContext,
  ratio: number,
) {
  const bounded = BigNumber.max(0, BigNumber.min(100, new BigNumber(ratio))).div(100);
  const price = new BigNumber(referencePrice(state, context));
  if (state.side === "buy") {
    if (!context.availableQuote.isFinite() || context.availableQuote.lte(0)) {
      return { basis: state.orderBasis, value: "" } as const;
    }
    const value = context.availableQuote.times(bounded);
    if (state.orderBasis === "value") {
      return { basis: "value" as const, value: value.isZero() ? "" : value.toFixed() };
    }
    if (!price.isFinite() || price.lte(0)) return { basis: "size" as const, value: "" };
    const size = floorHlSizeToLot(value.div(price), context.market.szDecimals);
    return { basis: "size" as const, value: size.isZero() ? "" : size.toFixed() };
  }

  if (!context.availableShares.isFinite() || context.availableShares.lte(0)) {
    return { basis: state.orderBasis, value: "" } as const;
  }
  const size = floorHlSizeToLot(context.availableShares.times(bounded), context.market.szDecimals);
  if (state.orderBasis === "size") {
    return { basis: "size" as const, value: size.isZero() ? "" : size.toFixed() };
  }
  const value = size.times(price);
  return {
    basis: "value" as const,
    value: value.isFinite() && value.gt(0) ? value.toFixed() : "",
  };
}

/**
 * Price 列只回价；Size / Total 列回价 + 该档累计份额。夹到被点档位价下的可下量，沿 SIGLA-1112
 * spot 口径刻意偏离官方「全量回填、按钮拦」。限价恒按份额计价，故盘口显示 quote 单位时也回 shares。
 * context 缺失（未连钱包 / 余额未到）时退化为只回价。
 */
function resolveBookLevel(
  state: OutcomeReducerState,
  context: AssessOutcomeOrderContext | null,
  intent: OutcomeBookLevelFillIntent,
): ResolvedBookLevel<OutcomeOrderBasis> {
  const price = intent.level.px;
  if (intent.column === "price" || context === null) return { price };
  const maxSize = outcomeMaxOrderSize(state.side, safeBN(price), context);
  const size = floorHlSizeToLot(
    BigNumber.min(safeBN(intent.level.total), maxSize),
    context.market.szDecimals,
  );
  return { price, size: { basis: "size", value: size.gt(0) ? size.toFixed() : "" } };
}

function isExtensionIntent(
  intent: OutcomeOrderTicketIntent,
): intent is OutcomeOrderTicketExtensionIntent {
  return intent.type === "chooseOutcomeSide";
}

export function reduceOutcomeOrderTicket(
  draft: OutcomeOrderDraft,
  intent: OutcomeOrderTicketIntent,
  context: OutcomeOrderTicketTransitionContext | null,
): OutcomeOrderDraft {
  if (intent.type === "chooseSide" && intent.side === draft.side) return draft;
  if (intent.type === "chooseOutcomeSide" && intent.outcomeSide === draft.outcomeSide) return draft;
  const reducer = createOrderTicketReducer<
    OutcomeReducerState,
    OutcomeOrderType,
    OutcomeOrderBasis,
    OutcomeTimeInForce,
    OutcomeBookLevelFillIntent,
    OutcomeOrderTicketPreferences,
    OutcomeOrderTicketExtensionIntent
  >({
    sizeBases: SIZE_BASES,
    resolveSizeBasisInput: (state, basis) =>
      context === null ? null : resolveBasisInput(state, context, basis),
    resolveSizeRatio: (state, ratio) =>
      context === null ? null : resolveRatioInput(state, context, ratio),
    resolveBookLevel: (state, level) => resolveBookLevel(state, context, level),
    resolveTimeInForceForOrderType: (state) => state.tif,
    limitOrderTypeFor: () => "limit",
    restorePreferences: (state, preferences) =>
      state.tif === preferences.timeInForce && state.timeInForce === preferences.timeInForce
        ? state
        : { ...state, tif: preferences.timeInForce, timeInForce: preferences.timeInForce },
    clearAfterSubmit,
    isExtensionIntent,
    reduceExtension: (state, extension) =>
      state.outcomeSide === extension.outcomeSide
        ? state
        : { ...emptyInputs(state), outcomeSide: extension.outcomeSide },
    resetInvariants: [
      {
        shouldReset: (current, transition, next) =>
          transition.type === "chooseSide" && current.side !== next.side,
        reset: emptyInputs,
      },
      {
        shouldReset: (_current, transition) => transition.type === "switchOrderType",
        reset: clearAfterSubmit,
      },
      {
        // 口径被纠回时旧输入按另一单位解读已无意义（如盘口点价把市价买降级为限价），直接清空。
        shouldReset: (_current, _transition, next) =>
          next.orderBasis !== outcomeOrderBasisFor(next.orderType, next.side),
        reset: (state) => ({
          ...emptyInputs(state),
          orderBasis: outcomeOrderBasisFor(state.orderType, state.side),
        }),
      },
    ],
  });
  const current = toReducerState(draft);
  const next = reducer(current, intent);
  return next === current ? draft : toOutcomeOrderDraft(next);
}
