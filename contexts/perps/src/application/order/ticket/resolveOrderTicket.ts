import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { safeBN, type FeedFreshness } from "@sigla/shared-kernel";
import {
  presentSideVerdict,
  type SideVerdict,
  type SubmitAttempt,
  type TwapSchedule,
} from "@sigla/trading-kernel";

import { quoteChaseEntryPrice } from "../../../domain/calculators/chasePriceDecision";
import {
  summarizeOrderConfirmation,
  type OrderConfirmation,
  type OrderConfirmationFeeRates,
} from "../../../domain/calculators/orderConfirmationSummary";
import {
  isScale,
  isTrailingStop,
  isTwap,
  needsLimitPrice,
  needsTriggerPrice,
  triggerSpec,
} from "../../../domain/calculators/orderDraftSelectors";
import { carriesBuilderFee, orderFeeRates } from "../../../domain/calculators/orderFeeRates";
import type { ScaleLadder } from "../../../domain/calculators/scaleLadder";
import { estimateSlippageRatio } from "../../../domain/calculators/SlippageCalculator";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpsBbo } from "../../../domain/entities/OrderBookProjection";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { MarginMode, Position } from "../../../domain/entities/Position";
import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { OrderDraftVars } from "../../../domain/value-objects/orderIntent";
import type {
  OrderDraftBlocker,
  OrderDraftIssueField,
} from "../../../domain/value-objects/orderIssue";
import type { OrderBookSnapshot } from "../../margin/MarginService";
import {
  draftMaxReferencePrice,
  resolveOrderSize,
  resolveOrderSizeRatio,
  type OrderSizeContext,
} from "../submit/OrderSubmission";
import {
  assessOrderDraft,
  type AssessOrderContext,
  type OrderDraftAssessment,
  type PerpsSidePresentation,
} from "./assessOrderDraft";
import { createTicketCalculations } from "./createTicketCalculations";
import { estimateOrderFooterFromDraft } from "./estimateOrderFooter";
import { resolveMaxOrderSize } from "./maxOrderSize";
import { PERPS_ORDER_ISSUE_RULES } from "./orderIssueRules";
import { resolvePerpsOrderFooter, type PerpsOrderTicketFooter } from "./perpsOrderFooter";
import { emptyRequiredOrderFields } from "./requiredOrderFields";
import { resolveTwapTriggerRelation, type TwapTriggerRelation } from "./twapAdvanced";

export interface ResolvePerpsOrderTicketInput {
  readonly draft: OrderDraft;
  /** 每侧的提交尝试位（ADR-0107 Addendum B2）：决定空必填类问题是否亮出。 */
  readonly attempted: Readonly<Record<OrderSide, boolean>>;
  readonly market: PerpMarket;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly isTradingModeAuthoritative: boolean;
  readonly maxSlippageBps: number;
  readonly accountReadState: PerpsAccountReadState;
  readonly accountMode?: AccountAbstractionMode;
  readonly capacity?: TradeCapacity;
  readonly book?: OrderBookSnapshot;
  readonly bbo?: PerpsBbo;
  readonly mid?: string;
  readonly mark?: string;
  /**
   * 预填闸（ADR-0324 决定 7）：依赖数据非 `fresh` 时不给预填。
   * - `sizePresetDisabled`：账户摘要 / 逐方向额度非 fresh，百分比滑杆与 Max 下单量不可用；
   * - `bookPrefillDisabled`：盘口 feed 非 fresh，点档填价不可用。
   * 缺省 false（纯函数调用方与测试不必显式传）。
   */
  readonly sizePresetDisabled?: boolean;
  readonly bookPrefillDisabled?: boolean;
  /**
   * 持仓读侧的新鲜度（ADR-0324 决定 7 延伸，SIG-183）：主 DEX 市场 = 账户摘要，HIP-3 市场 = 所属 DEX 切片。
   * 非 `fresh`（`stale` / `lost`）时持仓是「未知」而非「无」：`positionReadState` 落 `unknown`，
   * reduce-only 可减量按 0、强平价 / 净仓预览不出数（不拿陈旧持仓当真值，更不当成空仓）。
   * 缺省 `fresh`（纯函数调用方与既有测试不必显式传）。
   */
  readonly positionFreshness?: FeedFreshness;
  readonly chase?: AssessOrderContext["chase"];
  /** HL `userFees` 原始费率（不含 builder fee）；ticket 发布的 `fields.feeRates` 是本单实际适用费率。 */
  readonly feeRates?: OrderConfirmationFeeRates;
  /**
   * HIP-3 市场的持仓（SIGLA-1310）：`accountReadState` 恒为主 DEX 摘要，`market` 所属 HIP-3 DEX
   * 的仓位必须由调用方从全 DEX 持仓读模型（`usePerpsDexPositions`）另外取得。主 DEX 市场忽略此字段，
   * 继续从 `accountReadState` 派生——避免为未涉及的市场改变既有行为。
   */
  readonly dexPosition?: Position;
  /**
   * 该侧写目标（市场 × 方向）上有未决写尝试（ADR-0204 决策 3）：裁决锁成 `unresolvedAttempt`，
   * 压过其他原因、按钮仍可点（点击即提示去核实）。缺省 = 不锁。
   */
  readonly unresolved?: Readonly<Record<OrderSide, boolean>>;
}

export type PerpsAccountReadState =
  | { readonly status: "loaded"; readonly account: AccountSummary }
  | { readonly status: "error"; readonly cachedAccount?: AccountSummary }
  | { readonly status: "loading" | "unavailable" };

export type PerpsPositionReadState =
  | {
      readonly status: "loaded";
      readonly market: PerpMarket;
      readonly position: Position | undefined;
    }
  | {
      /** `unknown` = 账户 / 持仓数据已读到但非 fresh：持仓是未知，不是「无」。 */
      readonly status: "loading" | "error" | "unavailable" | "unknown";
      readonly market: PerpMarket;
    };

/** 持仓读侧非 fresh 即「未知」（SIG-183）：显示侧裁决与意图换算（`dispatch`）共用这一个判据。 */
export function isPositionUnknown(freshness: FeedFreshness | undefined): boolean {
  return (freshness ?? "fresh") !== "fresh";
}

export function accountForTicketCalculation(
  state: PerpsAccountReadState,
): AccountSummary | undefined {
  if (state.status === "loaded") return state.account;
  if (state.status === "error") return state.cachedAccount;
  return undefined;
}

/** `confirmation` = 当前写侧 intent 的确认页 view model（覆盖全部 kind）；vars 不成形时为 null。 */
export type PerpsSideVerdict = SideVerdict<
  OrderDraftBlocker,
  OrderDraftIssueField,
  PerpsOrderTicketFooter,
  OrderConfirmation,
  OrderDraftVars
>;

export type PerpsSubmitAttempt = SubmitAttempt<OrderDraftBlocker, OrderDraftIssueField>;

export interface PerpsOrderTicketFields {
  readonly side: OrderDraft["side"];
  readonly tab: OrderDraft["tab"];
  readonly orderBasis: OrderDraft["orderBasis"];
  readonly sizeInput: string;
  readonly valueInput: string;
  readonly marginInput: string;
  readonly price: string;
  readonly triggerPrice: string;
  readonly tif: OrderDraft["tif"];
  readonly reduceOnly: boolean;
  readonly tpsl: OrderDraft["tpsl"];
  readonly twapRunningDays: string;
  readonly twapRunningHours: string;
  readonly twapRunningMinutes: string;
  readonly twapRandomize: boolean;
  readonly twapAdvancedEnabled: boolean;
  readonly twapTriggerPrice: string;
  /** Trigger 相对 mark 的方向，壳据此选 `(Above)` / `(Below)` 标签；不可判时 null。 */
  readonly twapTriggerRelation: TwapTriggerRelation | null;
  readonly twapMaxPrice: string;
  readonly twapMinPrice: string;
  readonly scaleStartPrice: string;
  readonly scaleEndPrice: string;
  readonly scaleTotalOrders: string;
  readonly scaleSizeSkew: string;
  readonly trailingRetracement: string;
  readonly trailingRetracementUnit: OrderDraft["trailingRetracementUnit"];
  readonly trailingActivationEnabled: boolean;
  readonly trailingActivationPrice: string;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly size: string;
  readonly sizeRatio: number;
  readonly slippageSize: string;
  readonly referencePrice: string;
  /** Chase 当前 side 的首腿挂单价（只供展示；footer 估值锚 mid，见 estimateOrderFooter）；非 Chase 或 BBO 未就绪为 null。 */
  readonly chasePrice: string | null;
  readonly mid: string | undefined;
  readonly mark: string | undefined;
  readonly bbo: PerpsBbo | undefined;
  /** 见 `ResolvePerpsOrderTicketInput.sizePresetDisabled`。 */
  readonly sizePresetDisabled: boolean;
  /** 见 `ResolvePerpsOrderTicketInput.bookPrefillDisabled`。 */
  readonly bookPrefillDisabled: boolean;
  readonly available: Readonly<Record<OrderSide, BigNumber | undefined>>;
  readonly position: Position | undefined;
  readonly positionReadState: PerpsPositionReadState;
  /** 本单实际适用费率：HL 费率 + builder fee（TWAP / Trailing Stop 无 builder，见 `orderFeeRates`）。 */
  readonly feeRates: OrderConfirmationFeeRates | undefined;
  readonly capabilities: {
    readonly needsLimitPrice: boolean;
    readonly needsTriggerPrice: boolean;
    readonly isScale: boolean;
    readonly isTwap: boolean;
    readonly isTrailingStop: boolean;
    readonly trigger: {
      readonly tpsl: "tp" | "sl";
      readonly isMarket: boolean;
    } | null;
    readonly showsTimeInForce: boolean;
  };
  readonly scalePreview: {
    readonly ladder: ScaleLadder;
  } | null;
  readonly twapPreview: {
    readonly schedule: TwapSchedule;
  } | null;
}

export interface ResolvedPerpsOrderTicket {
  readonly fields: PerpsOrderTicketFields;
  readonly buy: PerpsSideVerdict;
  readonly sell: PerpsSideVerdict;
  /** 对不可提交草稿的一次尝试该聚焦哪格、亮哪条（runtime 私有，不进展示快照）。 */
  readonly attempts: Readonly<Record<OrderSide, PerpsSubmitAttempt | null>>;
}

function confirmationForSide(
  assessment: OrderDraftAssessment,
  input: {
    readonly bbo: PerpsBbo | undefined;
    readonly feeRates: OrderConfirmationFeeRates | undefined;
    readonly referencePrice: string;
    readonly chaseNotional: BigNumber | undefined;
    readonly twapSchedule: TwapSchedule | null;
  },
  calculations: ReturnType<typeof createTicketCalculations>,
): OrderConfirmation | null {
  if (assessment.vars === null) return null;
  return summarizeOrderConfirmation(
    {
      request: assessment.vars,
      referencePrice: input.referencePrice,
      chaseNotional: input.chaseNotional,
      bbo: input.bbo,
      feeRates: input.feeRates,
      twapSchedule: input.twapSchedule,
    },
    calculations.scaleLadder,
  );
}

function toVerdict(
  assessment: OrderDraftAssessment,
  presentation: PerpsSidePresentation,
  footer: PerpsOrderTicketFooter,
  confirmation: OrderConfirmation | null,
  maxSize: BigNumber,
): PerpsSideVerdict {
  const common = {
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    footer,
    confirmation,
    maxSize,
  };
  if (presentation.reason === null) {
    if (assessment.vars === null) {
      throw new Error("Submittable order assessment must provide vars");
    }
    return { ...common, canSubmit: true, button: "ready", reason: null, vars: assessment.vars };
  }
  return {
    ...common,
    canSubmit: false,
    button: presentation.button,
    reason: presentation.reason,
  };
}

export function resolveOrderTicket(
  input: ResolvePerpsOrderTicketInput,
  calculations = createTicketCalculations(),
): ResolvedPerpsOrderTicket {
  const { draft } = input;
  const account = accountForTicketCalculation(input.accountReadState);
  const positionUnknown = isPositionUnknown(input.positionFreshness);
  // 缓存键只取「是否带 builder」而非 tab：同类 tab 间切换复用同一对象，selector 引用稳定。
  const feeRates = calculations.feeRates([input.feeRates, carriesBuilderFee(draft.tab)], () =>
    input.feeRates === undefined ? undefined : orderFeeRates(input.feeRates, draft.tab),
  );
  const sizeContext: OrderSizeContext = {
    market: input.market,
    leverage: input.leverage,
    marginMode: input.marginMode,
    canUseTradingMode:
      input.accountReadState.status === "unavailable" || input.isTradingModeAuthoritative,
    ...(account ? { account } : {}),
    ...(input.capacity ? { capacity: input.capacity } : {}),
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    ...(input.mark !== undefined ? { mark: input.mark } : {}),
    ...(input.dexPosition ? { dexPosition: input.dexPosition } : {}),
    ...(positionUnknown ? { positionUnknown } : {}),
    calculateScaleReference: calculations.scaleReference,
  };
  const assessmentContext: AssessOrderContext = {
    calculateScaleLadder: calculations.scaleLadder,
    calculateTwapSchedule: calculations.twapSchedule,
    ...sizeContext,
    maxSlippageBps: input.maxSlippageBps,
    ...(input.bbo ? { bbo: input.bbo } : {}),
    ...(input.chase ? { chase: input.chase } : {}),
  };
  // L2 只影响执行估算，不让盘口通知重新做两侧订单合法性裁决。
  const assessmentInputs = [
    draft,
    input.market,
    input.leverage,
    input.marginMode,
    sizeContext.canUseTradingMode,
    account,
    input.capacity,
    input.mid,
    input.mark,
    input.maxSlippageBps,
    input.bbo,
    draft.tab === "chase" ? input.chase : undefined,
    input.dexPosition,
    positionUnknown,
  ];
  const buyAssessment = calculations.buy(assessmentInputs, () =>
    assessOrderDraft({ ...draft, side: "buy" }, assessmentContext),
  );
  const sellAssessment = calculations.sell(assessmentInputs, () =>
    assessOrderDraft({ ...draft, side: "sell" }, assessmentContext),
  );
  const present = (side: OrderSide, assessment: OrderDraftAssessment) => {
    const unresolved = input.unresolved?.[side] === true;
    // 未决时空必填不再抢聚焦：本次尝试的原因必须就是这把锁。
    const emptyRequired = unresolved ? [] : emptyRequiredOrderFields({ ...draft, side });
    return (side === "buy" ? calculations.buyPresentation : calculations.sellPresentation)(
      [assessment, input.attempted[side], emptyRequired.join(), unresolved],
      () =>
        presentSideVerdict({
          raised: unresolved
            ? [{ code: "unresolvedAttempt" }, ...assessment.issues]
            : assessment.issues,
          rules: PERPS_ORDER_ISSUE_RULES,
          attempted: input.attempted[side],
          emptyRequired,
        }),
    );
  };
  const buyPresentation = present("buy", buyAssessment);
  const sellPresentation = present("sell", sellAssessment);
  const footer = calculations.footer(
    [
      draft,
      input.market,
      input.leverage,
      input.marginMode,
      sizeContext.canUseTradingMode,
      account,
      input.accountMode,
      input.capacity,
      input.book,
      input.mid,
      input.mark,
      input.maxSlippageBps,
      input.dexPosition,
      positionUnknown,
    ],
    () =>
      // 持仓未知时下单后净仓 / 强平价无从算起：估值整体不出（footer 落「未知」），不按空仓估。
      positionUnknown
        ? null
        : estimateOrderFooterFromDraft(
            {
              market: input.market,
              draft,
              leverage: input.leverage,
              marginMode: input.marginMode,
              canUseTradingMode: sizeContext.canUseTradingMode,
              maxSlippageBps: input.maxSlippageBps,
              ...(account ? { account } : {}),
              ...(input.accountMode ? { accountMode: input.accountMode } : {}),
              ...(input.capacity ? { capacity: input.capacity } : {}),
              ...(input.book ? { book: input.book } : {}),
              ...(input.mid !== undefined ? { midPrice: input.mid } : {}),
              ...(input.mark !== undefined ? { markPrice: input.mark } : {}),
              ...(input.dexPosition ? { dexPosition: input.dexPosition } : {}),
            },
            calculations.footerSides,
          ),
  );
  // 持仓未知时 position 恒 undefined 且不得读作「无」：读 positionReadState 才能分辨。
  const position = positionUnknown
    ? undefined
    : input.market.isMainDex
      ? account?.findPosition(input.market.coin)
      : input.dexPosition;
  // 非 fresh 的账户 feed 在运行时表现为 `error` + `cachedAccount`：缓存仓位同样是「未知」，不是「无」。
  const hasStaleAccountData =
    input.accountReadState.status === "loaded" ||
    (input.accountReadState.status === "error" &&
      input.accountReadState.cachedAccount !== undefined);
  const positionReadState: PerpsPositionReadState =
    positionUnknown && hasStaleAccountData
      ? { status: "unknown", market: input.market }
      : input.accountReadState.status === "loaded"
        ? { status: "loaded", market: input.market, position }
        : { status: input.accountReadState.status, market: input.market };
  const maxSize = (side: OrderSide) =>
    resolveMaxOrderSize({
      side,
      reduceOnly: draft.reduceOnly,
      limitPrice: draftMaxReferencePrice(draft, input.market, calculations.scaleReference),
      ...(input.capacity ? { capacity: input.capacity } : {}),
      ...(position ? { position } : {}),
    });
  const sizeInputs = [
    draft,
    input.market,
    input.leverage,
    input.marginMode,
    sizeContext.canUseTradingMode,
    account,
    input.capacity,
    input.mid,
    input.mark,
    input.dexPosition,
    positionUnknown,
  ];
  const size = calculations.size(sizeInputs, () => resolveOrderSize(draft, sizeContext));
  const orderSize = new BigNumber(size);
  const marginInput = safeBN(draft.marginInput);
  const unknownMarginSize =
    draft.orderBasis === "margin" &&
    !sizeContext.canUseTradingMode &&
    marginInput.isFinite() &&
    marginInput.gt(0);
  const orderSizeZero = !unknownMarginSize && (!orderSize.isFinite() || orderSize.lte(0));
  const slippageSize = calculations.slippageSize([...sizeInputs, size], () =>
    draft.price === ""
      ? resolveOrderSize({ ...draft, price: input.mark ?? "" }, sizeContext)
      : size,
  );
  const referencePrice = needsLimitPrice(draft.tab)
    ? draft.price
    : (input.mark ?? input.mid ?? "0");
  const scaleLadder = isScale(draft.tab)
    ? calculations.scaleLadder(
        {
          side: draft.side,
          startPrice: draft.scaleStartPrice,
          endPrice: draft.scaleEndPrice,
          totalOrders: draft.scaleTotalOrders,
          sizeSkew: draft.scaleSizeSkew,
          totalSize: size,
        },
        input.market,
      )
    : null;
  const twapSchedule = isTwap(draft.tab)
    ? calculations.twapSchedule(
        {
          days: draft.twapRunningDays,
          hours: draft.twapRunningHours,
          minutes: draft.twapRunningMinutes,
        },
        // 子单量按提交量派生，摘要与提交同源；mid 只影响「抬到 $10 名义值」那一档。
        { size, price: input.mid },
      )
    : null;
  const trigger = triggerSpec(draft.tab);
  const { book, mid } = input;
  const slippage =
    book === undefined || mid === undefined
      ? { buy: null, sell: null }
      : {
          buy: calculations.buySlippage([book.asks, slippageSize, mid], () =>
            estimateSlippageRatio({ levels: book.asks, size: slippageSize, mid }),
          ),
          sell: calculations.sellSlippage([book.bids, slippageSize, mid], () =>
            estimateSlippageRatio({ levels: book.bids, size: slippageSize, mid }),
          ),
        };
  const footerFor = (side: OrderSide, assessment: OrderDraftAssessment) =>
    resolvePerpsOrderFooter({
      side,
      draft,
      estimate: footer,
      canPreview: assessment.canPreview,
      connected: input.accountReadState.status !== "unavailable",
      accountAvailable: account !== undefined && !positionUnknown,
      accountLoaded: input.accountReadState.status === "loaded",
      isTradingModeAuthoritative: input.isTradingModeAuthoritative,
      orderSizeZero,
      position,
      slippage: slippage[side],
    });
  const buyFooter = footerFor("buy", buyAssessment);
  const sellFooter = footerFor("sell", sellAssessment);
  const confirmationInput = { bbo: input.bbo, feeRates, referencePrice, twapSchedule };

  return {
    fields: {
      ...draft,
      leverage: input.leverage,
      marginMode: input.marginMode,
      size,
      sizeRatio: calculations.sizeRatio(sizeInputs, () =>
        resolveOrderSizeRatio(draft, sizeContext),
      ),
      slippageSize,
      referencePrice,
      twapTriggerRelation:
        draft.tab === "twap"
          ? resolveTwapTriggerRelation(draft, { market: input.market, mark: input.mark })
          : null,
      chasePrice:
        draft.tab === "chase" && input.chase
          ? quoteChaseEntryPrice({
              market: input.market,
              side: draft.side,
              bbo: input.bbo,
              boundaryPrice: input.chase.boundaryFor(draft.side).boundaryPrice,
            })
          : null,
      mid: input.mid,
      mark: input.mark,
      bbo: input.bbo,
      sizePresetDisabled: input.sizePresetDisabled === true,
      bookPrefillDisabled: input.bookPrefillDisabled === true,
      available: {
        buy: input.capacity?.availableFor("buy") ?? account?.availableToTrade,
        sell: input.capacity?.availableFor("sell") ?? account?.availableToTrade,
      },
      position,
      positionReadState,
      feeRates,
      capabilities: {
        needsLimitPrice: needsLimitPrice(draft.tab),
        needsTriggerPrice: needsTriggerPrice(draft.tab),
        isScale: isScale(draft.tab),
        isTwap: isTwap(draft.tab),
        isTrailingStop: isTrailingStop(draft.tab),
        trigger,
        showsTimeInForce: (needsLimitPrice(draft.tab) && trigger === null) || isScale(draft.tab),
      },
      scalePreview: scaleLadder === null ? null : { ladder: scaleLadder },
      twapPreview: twapSchedule === null ? null : { schedule: twapSchedule },
    },
    buy: toVerdict(
      buyAssessment,
      buyPresentation,
      buyFooter,
      confirmationForSide(
        buyAssessment,
        { ...confirmationInput, chaseNotional: footer?.orderValue ?? undefined },
        calculations,
      ),
      calculations.buyMax(
        [
          draft.reduceOnly,
          draft.tab,
          draft.price,
          draft.side,
          draft.scaleStartPrice,
          draft.scaleEndPrice,
          draft.scaleTotalOrders,
          draft.scaleSizeSkew,
          input.capacity,
          position,
        ],
        () => maxSize("buy"),
      ),
    ),
    sell: toVerdict(
      sellAssessment,
      sellPresentation,
      sellFooter,
      confirmationForSide(
        sellAssessment,
        { ...confirmationInput, chaseNotional: footer?.orderValue ?? undefined },
        calculations,
      ),
      calculations.sellMax(
        [
          draft.reduceOnly,
          draft.tab,
          draft.price,
          draft.side,
          draft.scaleStartPrice,
          draft.scaleEndPrice,
          draft.scaleTotalOrders,
          draft.scaleSizeSkew,
          input.capacity,
          position,
        ],
        () => maxSize("sell"),
      ),
    ),
    attempts: { buy: buyPresentation.attempt, sell: sellPresentation.attempt },
  };
}
