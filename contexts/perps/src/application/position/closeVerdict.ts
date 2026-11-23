/**
 * closeVerdict —— 平仓 / 反手「能不能提交」的**唯一**判定（纯，ADR-0108 决策 3）。
 *
 * 收编此前的两套判据：市价平仓弹窗手搓 `lotSize.gt(0) && mid !== undefined && !belowMinNotional`，
 * 限价平仓弹窗调 `canSubmitCloseDraft`——兄弟弹窗、一条规则、两个拥有者，交易者因此会在两个窗
 * 之间看到自相矛盾的按钮状态。三种模式（market / limit / chase）+ 反手在这里合流。
 *
 * `isPending` 刻意**不**进本函数：in-flight 归写动作折叠工厂（`useTradingWriteAction`），
 * 与门、确认一起处理；这里只回答「这份草稿本身合不合法」。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import { resolveTrailingRetracement } from "../../domain/calculators/trailingStop";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import type { OrderDraftBlocker } from "../../domain/value-objects/orderIssue";
import type { TrailingRetracementUnit } from "../../domain/value-objects/trailingStop";
import type { ChaseCloseDraft } from "../order/chase/chaseClose";
import type { ClosePlan } from "../order/close/closePlan";

/** 平仓 / 反手的动作侧 blocker 闭集（perps 专属词汇，不上浮到 account）。 */
export type CloseBlocker =
  | "noPosition"
  | "missingPrice"
  | "belowMinNotional"
  | "chaseBoundaryInvalid"
  | "reduceOnlyTooLarge"
  /** 该持仓上一次平仓 / 反手结果不明、尚未核实（ADR-0204 未决写尝试）。 */
  | "unresolvedAttempt";

export type CloseVerdict =
  { readonly canSubmit: true } | { readonly canSubmit: false; readonly reason: CloseBlocker };

const OK: CloseVerdict = { canSubmit: true };
const blocked = <TBlocker extends CloseBlocker | OrderDraftBlocker>(
  reason: TBlocker,
): { readonly canSubmit: false; readonly reason: TBlocker } => ({ canSubmit: false, reason });

export type ResolveCloseVerdictInput =
  | { readonly mode: "market"; readonly plan: ClosePlan; readonly mid: string | undefined }
  | { readonly mode: "limit"; readonly plan: ClosePlan; readonly validLimitPrice: boolean }
  | { readonly mode: "chase"; readonly plan: ClosePlan; readonly chaseDraft: ChaseCloseDraft };

/** 平仓草稿裁决：先看有没有可平的量，再看价，最后看部分平仓的最小名义额。 */
export function resolveCloseVerdict(input: ResolveCloseVerdictInput): CloseVerdict {
  // sub-lot（pct 太小、截断后 < 1 lot）floor 到 0 ⇒ 没有可平的量。
  if (!input.plan.lotSize.gt(0)) return blocked("noPosition");
  // 数量超过持仓：不静默夹取，原因交给壳（对齐官方 `Reduce Only Too Large`）。
  if (input.plan.exceedsPosition) return blocked("reduceOnlyTooLarge");

  switch (input.mode) {
    case "market":
      if (input.mid === undefined) return blocked("missingPrice");
      break;
    case "limit":
      if (!input.validLimitPrice) return blocked("missingPrice");
      break;
    case "chase":
      if (input.chaseDraft.currentPrice === null) return blocked("missingPrice");
      if (!input.chaseDraft.boundary.valid) return blocked("chaseBoundaryInvalid");
      break;
  }

  // 部分平仓且名义价值 < MIN_NOTIONAL_USDC ⇒ HL 会拒（testnet 实测），提交前就拦。
  if (input.plan.belowMinNotional) return blocked("belowMinNotional");
  return OK;
}

/** 反手裁决：反手是「整仓 2× 反向市价」，只需要有仓 + 有市价（不涉及部分平仓的最小名义额）。 */
export function resolveReverseVerdict(input: {
  /** null = 弹窗未开 / 无仓（hook 必须无条件调用，故容忍 null）。 */
  readonly position: Position | null;
  readonly mid: string | undefined;
}): CloseVerdict {
  if (input.position === null || input.position.isFlat) return blocked("noPosition");
  if (input.mid === undefined) return blocked("missingPrice");
  return OK;
}

/**
 * 持仓行 Trailing 平仓的 blocker —— 复用下单面已有的 trailing 词汇（`OrderDraftBlocker`），
 * **不新造**一套：两个入口是同一个内核能力，校验失败的原因也该是同一组名字。
 * 与平仓票的 `PositionCloseBlocker = CloseBlocker | OrderDraftBlocker` 同型。
 */
export type TrailingStopCloseBlocker = CloseBlocker | OrderDraftBlocker;

export type TrailingStopCloseVerdict =
  | { readonly canSubmit: true }
  | { readonly canSubmit: false; readonly reason: TrailingStopCloseBlocker };

export interface ResolveTrailingStopCloseVerdictInput {
  readonly plan: ClosePlan;
  readonly market: PerpMarket;
  /** 回撤数值（用户手填串）。 */
  readonly retracement: string;
  readonly retracementUnit: TrailingRetracementUnit;
  /** Activation Price checkbox（官方是可选项，不勾则 wire `activationPx: null`）。 */
  readonly activationEnabled: boolean;
  readonly activationPrice: string;
}

/**
 * 持仓行 Trailing 平仓裁决：先量、再回撤、再可选激活价、最后部分平仓的最小名义额。
 *
 * 排序不是随意的——回撤是这个弹窗的主字段，它坏了就该先报它；min-notional 放最后与
 * `resolveCloseVerdict` 一致。官方客户端对空回撤**不拦**（Place Order 仍 enabled），
 * 我方按仓库口径明确阻断并给出原因，不照抄（同 CONTEXT「Trailing Stop」词条）。
 */
export function resolveTrailingStopCloseVerdict(
  input: ResolveTrailingStopCloseVerdictInput,
): TrailingStopCloseVerdict {
  if (!input.plan.lotSize.gt(0)) return blocked("noPosition");
  if (input.plan.exceedsPosition) return blocked("reduceOnlyTooLarge");

  if (input.retracement === "") return blocked("missingTrailingRetracement");
  const retracement = resolveTrailingRetracement({
    value: input.retracement,
    unit: input.retracementUnit,
  });
  // 与 `buildTrailingStopCloseVars` 同一个解析器：这里给原因，那里给 payload，公式不分叉。
  if (retracement === null) return blocked("invalidTrailingRetracement");

  if (input.activationEnabled) {
    if (input.activationPrice === "") return blocked("missingTrailingActivationPrice");
    // 🔴 `isValidPriceTick` 对 `0` / 负数 / NaN（safeBN 归 0）恒真，先自己拦非正再判 tick。
    const activationBN = safeBNNullable(input.activationPrice);
    if (
      activationBN === null ||
      !activationBN.gt(0) ||
      !input.market.isValidPriceTick(input.activationPrice)
    ) {
      return blocked("invalidTrailingActivationPrice");
    }
  }

  if (input.plan.belowMinNotional) return blocked("belowMinNotional");
  return OK;
}
