/**
 * usePositionCloseAction —— 单仓平仓票形写动作（web Market / Limit·Chase / Trailing 平仓弹窗、
 * mobile 统一平仓 sheet 共用）。
 *
 * 一张票 = 草稿 + 回显字段 + 成品写动作（ADR-0107 / 0108）：草稿、plan、价格合法性与唯一裁决在
 * 纯核 `positionClose`，本 hook 只持 React state、补齐 Chase 的会话计数与边界投影，并把裁决折进
 * `TradingWriteAction`。壳读 `fields` 渲染、`dispatch` 编辑、按钮只看 `action.disabled` /
 * `action.isPending`、点击只调 `action.run()`，落地判定用 `isPositionCloseLanded`。
 *
 * `mode` 是打开面的 UI 选择（web 各弹窗 / 限价弹窗内下拉、mobile sheet 内下拉），草稿跨模式保留。
 */
import { useState } from "react";
import type BigNumber from "bignumber.js";

import {
  useTradingWriteAction,
  type TradingWriteAction,
  type UnresolvedWriteAttemptControl,
  type WriteActionVerdict,
} from "@sigla/account";
import { lockUnresolvedVerdict } from "@sigla/account/server";

import {
  resolveChaseCloseDraft,
  type ChaseCloseDraft,
  type ChaseCloseDraftInput,
} from "../../application/order/chase/chaseClose";
import { countActiveChaseSessions } from "../../application/order/chase/chaseStart";
import {
  assessPositionClose,
  initialPositionCloseDraft,
  reducePositionClose,
  type PositionCloseBlocker,
  type PositionCloseDraft,
  type PositionCloseIntent,
  type PositionClosePricing,
  type PositionCloseResult,
  type TrailingCloseParams,
} from "../../application/order/close/positionClose";
import type { OrderSubmissionPhase } from "../../application/order/submit/OrderSubmitter";
import {
  positionWriteTarget,
  unresolvedControlOf,
} from "../../application/order/submit/unresolvedAttempt";
import { hasActiveChaseOrder } from "../../domain/entities/ChaseOrder";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import { useChaseSessions } from "../hooks/order/useChaseSessions";
import { useOrderSubmitOutcome } from "../hooks/order/useOrderSubmitOutcome";
import { useStartChase } from "../hooks/order/useStartChase";

export { isPositionCloseLanded } from "../../application/order/close/positionClose";
export type { PositionCloseBlocker, PositionCloseIntent, PositionCloseResult, TrailingCloseParams };

export type UsePositionCloseActionInput = {
  readonly position: Position;
  readonly market: PerpMarket;
} & (
  | {
      readonly mode: "market";
      /** 市价参考价（估 PnL + 保护价锚），口径由壳决定。 */
      readonly mid: string | undefined;
    }
  | { readonly mode: "limit" }
  | {
      readonly mode: "chase";
      readonly bbo: ChaseCloseDraftInput["bbo"];
      /** 追价上限输入（开关 / 单位 / 数值），UI 状态归壳。 */
      readonly boundary: {
        readonly enabled: boolean;
        readonly unit: ChaseCloseDraftInput["boundaryUnit"];
        readonly value: string;
      };
      /** 现货侧活跃 Chase 数（全局五单上限与永续合计）；与下单票同形必填，每次裁决重读。 */
      readonly readOtherChaseActiveCount: () => number;
    }
  | {
      readonly mode: "trailing";
      /** 标记价（min-notional / Est. PnL 近似成交价）。 */
      readonly mark: string | undefined;
      /** 回撤 / 激活价输入，UI 状态归壳。 */
      readonly trailing: TrailingCloseParams;
    }
);

export interface PositionCloseFields extends PositionCloseDraft {
  /** selected size 的整数百分比投影（0~100，供滑块）。 */
  readonly pct: number;
  /** lot 对齐后的可平量（sub-lot 为 0）。 */
  readonly lotSize: BigNumber;
  /** lot 对齐后的平仓数量串（sub-lot 显示 "0"）。 */
  readonly sizeStr: string;
  /** 按当前模式成交价估算的减仓 realized PnL；无价或 sub-lot 时 null。 */
  readonly estPnl: BigNumber | null;
  /** 部分平仓名义额 < MIN_NOTIONAL_USDC。 */
  readonly belowMinNotional: boolean;
  /** lot 对齐后的数量超过持仓——壳显示 `Reduce Only Too Large`，不改写输入。 */
  readonly exceedsPosition: boolean;
  /** 限价串非空但不合法——输入框标红。 */
  readonly priceInvalid: boolean;
  /** Chase 模式的边界与首腿 maker 价投影；其他模式 null。 */
  readonly chase: ChaseCloseDraft | null;
}

export interface PositionCloseAction {
  readonly fields: PositionCloseFields;
  readonly dispatch: (intent: PositionCloseIntent) => void;
  /**
   * 结果是交易写回执（ADR-0187）：壳只 `present(receipt)`，落地判定用 `isPositionCloseLanded`。
   * `unresolved` = 该持仓的未决写尝试（ADR-0204）：用户确认「我已核实」即 `resolve()`。
   */
  readonly action: TradingWriteAction<PositionCloseResult, PositionCloseBlocker> & {
    readonly unresolved: UnresolvedWriteAttemptControl;
  };
  /** 提交 / 对账相位（壳的 loading 态从这里读，不再包住 run 推导）。 */
  readonly submissionPhase: OrderSubmissionPhase | null;
}

export function usePositionCloseAction(input: UsePositionCloseActionInput): PositionCloseAction {
  const { position, market } = input;
  const order = useOrderSubmitOutcome();
  const chase = useStartChase();
  const chaseSessions = useChaseSessions();
  const ctx = { position, market };
  const [draft, setDraft] = useState(() => initialPositionCloseDraft(ctx));

  const chaseDraft =
    input.mode === "chase"
      ? resolveChaseCloseDraft({
          position,
          market,
          bbo: input.bbo,
          boundaryEnabled: input.boundary.enabled,
          boundaryUnit: input.boundary.unit,
          boundaryValue: input.boundary.value,
        })
      : null;
  let pricing: PositionClosePricing;
  if (input.mode === "market") pricing = { mode: "market", mid: input.mid };
  else if (input.mode === "trailing") {
    pricing = { mode: "trailing", mark: input.mark, trailing: input.trailing };
  } else if (input.mode === "chase" && chaseDraft !== null) {
    pricing = {
      mode: "chase",
      chase: chaseDraft,
      activeCount: countActiveChaseSessions(chaseSessions) + input.readOtherChaseActiveCount(),
      hasActiveFor: (coin, side) => hasActiveChaseOrder(chaseSessions, coin, side),
    };
  } else pricing = { mode: "limit" };
  const assessment = assessPositionClose(draft, ctx, pricing);
  const { plan, verdict: closeVerdict } = assessment;

  // 纯核按 pricing.mode 产出命令；平仓单与 Chase 启动都由内核分类成同一张回执。
  // 写目标 = 该持仓（ADR-0204）：结果不明后锁住本仓的各种平仓方式。
  const target = positionWriteTarget(position.coin);
  let verdict: WriteActionVerdict<PositionCloseResult, PositionCloseBlocker>;
  if (!closeVerdict.canSubmit) {
    verdict = { canRun: false, reason: closeVerdict.reason, attemptable: false };
  } else if (closeVerdict.command.kind === "order") {
    const { vars } = closeVerdict.command;
    verdict = { canRun: true, run: () => order.submit(vars, "close", target) };
  } else {
    const { vars } = closeVerdict.command;
    verdict = { canRun: true, run: () => chase.start(vars, target) };
  }

  const unresolved = unresolvedControlOf({ ledger: order.unresolved, target });
  const action = useTradingWriteAction({
    verdict: lockUnresolvedVerdict(verdict, unresolved, "unresolvedAttempt"),
    isPending: order.isPending || chase.isPending,
  });

  return {
    fields: {
      ...draft,
      pct: assessment.pct,
      lotSize: plan.lotSize,
      sizeStr: plan.sizeStr,
      estPnl: plan.estPnl,
      belowMinNotional: plan.belowMinNotional,
      exceedsPosition: plan.exceedsPosition,
      priceInvalid: assessment.priceInvalid,
      chase: chaseDraft,
    },
    dispatch: (next) => {
      setDraft((current) => reducePositionClose(current, next, ctx));
    },
    action: { ...action, unresolved },
    submissionPhase: order.submissionPhase,
  };
}
