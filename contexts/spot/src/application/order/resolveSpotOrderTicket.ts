import BigNumber from "bignumber.js";

import { floorHlSizeToLot, safeBN } from "@sigla/shared-kernel";
import {
  presentSideVerdict,
  reuseTicketResult,
  type ChaseBbo,
  type ChaseOrderVars,
  type SidePresentation,
  type SideVerdict,
  type SubmitAttempt,
} from "@sigla/trading-kernel";

import { createSpotOrderCalculations } from "../../domain/calculators/createSpotOrderCalculations";
import {
  summarizeSpotOrderConfirmation,
  type SpotOrderConfirmation,
} from "../../domain/calculators/spotOrderConfirmation";
import type { SpotOrderConfirmationFeeRates } from "../../domain/calculators/spotOrderFee";
import { spotOrderFeeRates } from "../../domain/calculators/spotOrderFeeRates";
import type { SpotMarket } from "../../domain/entities/SpotMarket";
import { resolveSpotChaseDraft, type ResolveSpotChaseDraftInput } from "./spotChaseDraft";
import {
  assessSpotOrderDraft,
  resolveSpotOrderSize,
  resolveSpotOrderSizeRatio,
  type AssessSpotOrderContext,
  type SpotOrderDraft,
  type SpotOrderIssueField,
  type SpotPlaceOrderVars,
} from "./SpotOrderAssessment";
import { emptyRequiredSpotOrderFields } from "./ticket/requiredSpotOrderFields";
import {
  resolveSpotOrderFooter,
  type SpotOrderBookLevels,
  type SpotOrderTicketFooter,
} from "./ticket/spotOrderFooter";
import { SPOT_ORDER_ISSUE_RULES, type SpotOrderTicketBlocker } from "./ticket/spotOrderIssueRules";

export type { SpotOrderTicketBlocker } from "./ticket/spotOrderIssueRules";
export type { SpotOrderTicketFooter } from "./ticket/spotOrderFooter";

export type SpotOrderTicketVars = SpotPlaceOrderVars | ChaseOrderVars<SpotMarket>;

type OrderSide = SpotOrderDraft["side"];

/** `confirmation` = 当前写侧 intent 的确认页 view model（覆盖全部 kind）；vars 不成形时为 null。 */
export type SpotSideVerdict = SideVerdict<
  SpotOrderTicketBlocker,
  SpotOrderIssueField,
  SpotOrderTicketFooter,
  SpotOrderConfirmation,
  SpotOrderTicketVars
>;

export type SpotSubmitAttempt = SubmitAttempt<SpotOrderTicketBlocker, SpotOrderIssueField>;

type SpotSidePresentation = SidePresentation<SpotOrderTicketBlocker, SpotOrderIssueField>;

export interface SpotOrderTicketFields extends SpotOrderDraft {
  readonly size: string;
  readonly sizeRatio: number;
  readonly mid: string | undefined;
  /** 预填闸（ADR-0324 决定 7）：spot 余额非 fresh 时百分比滑杆 / Max 下单量不可用。 */
  readonly sizePresetDisabled: boolean;
  /** 预填闸（ADR-0324 决定 7）：盘口 feed 非 fresh 时点档填价不可用。 */
  readonly bookPrefillDisabled: boolean;
  readonly availableBase: BigNumber;
  readonly availableQuote: BigNumber;
  readonly hasAvailableBase: boolean;
  readonly hasAvailableQuote: boolean;
  readonly chasePrice: string;
  readonly chaseBoundaryPrice: string | null;
  readonly bbo: ChaseBbo | undefined;
  /**
   * 这张草稿的**成交参考价**：限价档=用户限价、Chase=当前追价价、其余（市价 / Scale / TWAP）=mid。
   * 与 `maxSizeForSide` 用的是同一条锚点规则——发布出来是为了让两个壳的摘要行读同一个价，
   * 而不是各自在渲染层重挑一次（见 docs/architecture/entity-of-ddd.md）。缺 mid 时为空串。
   */
  readonly referencePrice: string;
  /**
   * 当前所选方向的本单实际适用费率：HL 现货费率 + builder fee（只加在非 TWAP 卖单，见
   * `spotOrderFeeRates`）。确认页与摘要同源，壳不各自取一份。
   */
  readonly feeRates: SpotOrderConfirmationFeeRates | undefined;
}

export interface ResolveSpotOrderTicketInput extends AssessSpotOrderContext {
  readonly draft: SpotOrderDraft;
  /** 每侧的提交尝试位（ADR-0107 Addendum B2）：决定空必填类问题是否亮出。 */
  readonly attempted: Readonly<Record<OrderSide, boolean>>;
  /** 当前订单类型的写口是否就绪（签名者 / repo；chase 看 runner）；缺省视为就绪。 */
  readonly writerReady?: boolean;
  /** HL `userFees` 的现货档（不含 builder fee）；未到时省略，确认页照实印 —。 */
  readonly feeRates?: SpotOrderConfirmationFeeRates;
  /** 原始（不分组）L2 盘口；只喂市价单的吃档滑点估算。 */
  readonly book?: SpotOrderBookLevels;
  readonly hasAvailableBase?: boolean;
  readonly hasAvailableQuote?: boolean;
  /** 预填闸（ADR-0324 决定 7）；缺省 false，见 `SpotOrderTicketFields`。 */
  readonly sizePresetDisabled?: boolean;
  readonly bookPrefillDisabled?: boolean;
  readonly chase?: Omit<ResolveSpotChaseDraftInput, "draft" | "context">;
  /**
   * 该侧写目标（市场 × 方向）上有未决写尝试（ADR-0204 决策 3）：裁决锁成 `unresolvedAttempt`，
   * 压过其他原因（含写口未就绪）、按钮仍可点（点击即提示去核实）。缺省 = 不锁。
   */
  readonly unresolved?: Readonly<Record<OrderSide, boolean>>;
}

export interface ResolvedSpotOrderTicket {
  readonly fields: SpotOrderTicketFields;
  readonly buy: SpotSideVerdict;
  readonly sell: SpotSideVerdict;
  /** 对不可提交草稿的一次尝试该聚焦哪格、亮哪条（runtime 私有，不进展示快照）。 */
  readonly attempts: Readonly<Record<OrderSide, SpotSubmitAttempt | null>>;
}

/** Buy 的 % 反填分母：限价=价格输入框；Market / TWAP=markPx（官方实测）；其余（Scale / Chase）维持 mid。 */
function buyMaxSizePriceBasis(input: ResolveSpotOrderTicketInput): string {
  const { orderType, price } = input.draft;
  if (orderType === "limit") return price;
  if (orderType === "market" || orderType === "twap") return input.markPx ?? "";
  return input.mid ?? "";
}

function maxSizeForSide(
  side: SpotOrderDraft["side"],
  input: ResolveSpotOrderTicketInput,
): BigNumber {
  if (side === "sell") return floorHlSizeToLot(input.availableBase, input.market.szDecimals);
  const referencePrice = safeBN(buyMaxSizePriceBasis(input));
  if (!referencePrice.isFinite() || referencePrice.lte(0)) return new BigNumber(0);
  return floorHlSizeToLot(input.availableQuote.div(referencePrice), input.market.szDecimals);
}

function toVerdict(
  presentation: SpotSidePresentation,
  vars: SpotOrderTicketVars | null,
  footer: SpotOrderTicketFooter,
  confirmation: SpotOrderConfirmation | null,
  maxSize: BigNumber,
): SpotSideVerdict {
  const common = {
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    footer,
    confirmation,
    maxSize,
  };
  if (presentation.reason === null) {
    if (vars === null) throw new Error("Submittable spot order assessment must provide vars");
    return { ...common, canSubmit: true, button: "ready", reason: null, vars };
  }
  return { ...common, canSubmit: false, button: presentation.button, reason: presentation.reason };
}

/**
 * 写口未就绪是装配态不是草稿问题：压过草稿成为主原因并置灰，但不进反馈面——
 * 草稿自身的字段 / 表单反馈照旧（尝试位置过也不会把它亮成表单错误）。
 */
function writerNotReady(presentation: SpotSidePresentation): SpotSidePresentation {
  const issue = { code: "writerNotReady" as const, field: "form" as const };
  return {
    button: "unavailable",
    reason: issue,
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    attempt: { issue, focus: "form" },
  };
}

/**
 * 未决写尝试（ADR-0204 决策 3）压过一切原因（含置灰类与写口未就绪）：结果没弄清前改输入也不该能
 * 重提；按钮仍可点，一次尝试只提示去核实、不抢聚焦。草稿自身的字段 / 表单反馈照旧。
 */
function unresolvedAttempt(presentation: SpotSidePresentation): SpotSidePresentation {
  const issue = { code: "unresolvedAttempt" as const, field: "form" as const };
  return {
    button: "attemptable",
    reason: issue,
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    attempt: { issue, focus: "form" },
  };
}

interface ResolvedSide {
  readonly verdict: SpotSideVerdict;
  readonly attempt: SpotSubmitAttempt | null;
  readonly chasePrice: string;
  readonly chaseBoundaryPrice: string | null;
}

function resolveSide(side: OrderSide, input: ResolveSpotOrderTicketInput): ResolvedSide {
  const draft = { ...input.draft, side };
  const feeRates = appliedFeeRates(input.feeRates, draft);
  const chaseDraft =
    draft.orderType === "chase"
      ? resolveSpotChaseDraft({
          draft,
          context: input,
          bbo: input.chase?.bbo,
          boundary: input.chase?.boundary ?? { enabled: false, unit: "percent", value: "" },
          // 缺省值只对应「整份 chase 输入缺席」（纯函数调用方）；hook 恒供 chase，seam 本身必填。
          sessions: input.chase?.sessions ?? [],
          otherActiveCount: input.chase?.otherActiveCount ?? 0,
        })
      : null;
  const assessment =
    chaseDraft?.order ??
    assessSpotOrderDraft(
      { ...draft, orderType: draft.orderType === "chase" ? "limit" : draft.orderType },
      input,
    );
  const vars = chaseDraft === null ? assessment.vars : chaseDraft.chase.vars;
  // 优先级：草稿裁决 > chase 启动（同一字段只亮最高优先级那条）。
  const draftPresentation = presentSideVerdict({
    raised: [...assessment.issues, ...(chaseDraft?.chase.blockers ?? []).map((code) => ({ code }))],
    rules: SPOT_ORDER_ISSUE_RULES,
    attempted: input.attempted[side],
    emptyRequired: emptyRequiredSpotOrderFields(draft),
  });
  const presentation =
    input.unresolved?.[side] === true
      ? unresolvedAttempt(draftPresentation)
      : input.writerReady === false
        ? writerNotReady(draftPresentation)
        : draftPresentation;
  const footer = resolveSpotOrderFooter({
    side,
    orderType: draft.orderType,
    assessment,
    book: input.book,
    mid: input.mid,
  });
  // 取该侧最终要发出去的那份 vars（chase 有自己的一份），费率档因此与提交意图同源。
  const confirmation =
    vars === null
      ? null
      : summarizeSpotOrderConfirmation({
          vars,
          orderValue: assessment.orderValue,
          feeRates,
          twapSchedule: assessment.twapSchedule,
        });
  return {
    verdict: toVerdict(presentation, vars, footer, confirmation, maxSizeForSide(side, input)),
    attempt: presentation.attempt,
    chasePrice: chaseDraft?.price ?? "",
    chaseBoundaryPrice: chaseDraft?.boundary.boundaryPrice ?? null,
  };
}

export function resolveSpotOrderTicket(
  input: ResolveSpotOrderTicketInput,
  calculations?: SpotTicketResolver,
): ResolvedSpotOrderTicket {
  if (calculations) return calculations(input);
  return resolveTicket(input, resolveSide);
}

/** HL 现货费率 → 该侧本单实际适用费率（费率未到时仍为 undefined）。 */
function appliedFeeRates(
  feeRates: SpotOrderConfirmationFeeRates | undefined,
  draft: Pick<SpotOrderDraft, "side" | "orderType">,
): SpotOrderConfirmationFeeRates | undefined {
  return feeRates === undefined
    ? undefined
    : spotOrderFeeRates(feeRates, { side: draft.side, kind: draft.orderType });
}

/** 锚点规则的单一实现；`maxSizeForSide` 的 limit/mid 判据在这里扩出 chase 一支。 */
function referencePriceFor(
  draft: SpotOrderDraft,
  chasePrice: string,
  mid: string | undefined,
): string {
  if (draft.orderType === "limit") return draft.price;
  if (draft.orderType === "chase") return chasePrice;
  return mid ?? "";
}

function resolveSizeFields(input: ResolveSpotOrderTicketInput) {
  return {
    size: resolveSpotOrderSize(input.draft, input),
    sizeRatio: resolveSpotOrderSizeRatio(input.draft, input),
  };
}

function resolveTicket(
  input: ResolveSpotOrderTicketInput,
  sideFor: typeof resolveSide,
  sizeFields: typeof resolveSizeFields = resolveSizeFields,
): ResolvedSpotOrderTicket {
  const buy = sideFor("buy", input);
  const sell = sideFor("sell", input);
  const selected = input.draft.side === "buy" ? buy : sell;
  return {
    fields: {
      ...input.draft,
      ...sizeFields(input),
      mid: input.mid,
      sizePresetDisabled: input.sizePresetDisabled === true,
      bookPrefillDisabled: input.bookPrefillDisabled === true,
      availableBase: input.availableBase,
      availableQuote: input.availableQuote,
      hasAvailableBase: input.hasAvailableBase ?? true,
      hasAvailableQuote: input.hasAvailableQuote ?? true,
      chasePrice: selected.chasePrice,
      chaseBoundaryPrice: selected.chaseBoundaryPrice,
      bbo: input.chase?.bbo,
      feeRates: appliedFeeRates(input.feeRates, input.draft),
      referencePrice: referencePriceFor(input.draft, selected.chasePrice, input.mid),
    },
    buy: buy.verdict,
    sell: sell.verdict,
    attempts: { buy: buy.attempt, sell: sell.attempt },
  };
}

type SpotTicketResolver = (input: ResolveSpotOrderTicketInput) => ResolvedSpotOrderTicket;

/** 每个运行时各持双侧依赖缓存；限价裁决不因 mid/BBO 或另一侧余额重复计算。 */
export function createSpotTicketResolver(): SpotTicketResolver {
  const cached = new Map<
    SpotOrderDraft["side"],
    {
      dependencies: ReadonlyArray<unknown>;
      result: ReturnType<typeof resolveSide>;
    }
  >();
  let previous: ResolvedSpotOrderTicket | undefined;
  const calculations = createSpotOrderCalculations();
  let sizing:
    | { dependencies: ReadonlyArray<unknown>; result: ReturnType<typeof resolveSizeFields> }
    | undefined;
  const sizeFields = (input: ResolveSpotOrderTicketInput) => {
    const dependencies = [
      input.market,
      // SpotOrderDraft 是 interface（无隐式索引签名）→ Object.values 落到 `(o: {}): any[]`
      // 重载。这里只按引用比对依赖，收成 unknown[] 即可，不让 any 外溢进数组。
      ...(Object.values(input.draft) as unknown[]),
      input.draft.orderType === "limit" ? undefined : input.mid,
      input.availableBase.toFixed(),
      input.availableQuote.toFixed(),
    ];
    const previousSizing = sizing;
    if (
      previousSizing &&
      dependencies.every((value, index) => Object.is(value, previousSizing.dependencies[index]))
    )
      return previousSizing.result;
    const result = resolveSizeFields(input);
    sizing = { dependencies, result };
    return result;
  };
  const sideFor: typeof resolveSide = (side, input) => {
    const { side: _side, ...draft } = input.draft;
    const dependencies = [
      input.market,
      ...Object.values(draft),
      input.draft.orderType === "limit" ? undefined : input.mid,
      side === "buy" ? input.availableQuote.toFixed() : input.availableBase.toFixed(),
      input.maxSlippageBps,
      // 🔴 费率必须进依赖：它异步晚到（HL `userFees` 是一次 HTTP），不进依赖时首帧算出的
      // 「无费率」结果会被这层记忆化一直复用，确认页的费率档与预估费用永远停在 —。
      // 按**值**比而不是按对象引用：壳每帧重建那个字面量，按引用比会让这层记忆化恒不命中。
      input.feeRates?.takerRate,
      input.feeRates?.makerRate,
      input.attempted[side],
      input.writerReady,
      input.unresolved?.[side],
      // 盘口只喂市价单的滑点估算：其余类型不因 L2 逐帧推送重做裁决。
      input.draft.orderType === "market" ? input.book : undefined,
      // ALO 穿价判据只看本侧对手价（买看 ask、卖看 bid），按值比；其余类型不因 BBO 逐帧推送重做裁决。
      input.draft.orderType === "limit" && input.draft.tif === "Alo"
        ? (side === "buy" ? input.bbo?.ask : input.bbo?.bid)?.toFixed()
        : undefined,
      ...(input.draft.orderType === "chase" ? [input.chase] : []),
    ];
    const saved = cached.get(side);
    if (saved && dependencies.every((value, index) => Object.is(value, saved.dependencies[index])))
      return saved.result;
    const result = reuseTicketResult(saved?.result, resolveSide(side, input));
    cached.set(side, { dependencies, result });
    return result;
  };
  return (input) => {
    previous = reuseTicketResult(
      previous,
      resolveTicket({ ...input, calculations }, sideFor, sizeFields),
    );
    return previous;
  };
}
