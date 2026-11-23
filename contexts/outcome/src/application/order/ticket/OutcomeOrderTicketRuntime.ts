import type BigNumber from "bignumber.js";
import { createStore } from "zustand/vanilla";

import type { TradingWriteIntentControl } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import {
  OrderTicketRuntime,
  type OrderTicketControllerOf,
  type OrderTicketPublication,
  type OrderTicketRuntimeInput,
  type OrderTicketRuntimeSpec,
  type OrderTicketSnapshot,
} from "@sigla/trading-kernel";

import type { OutcomeOrderFeeRates } from "../../../domain/calculators/outcomeOrderFeeRates";
import type { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../../domain/value-objects/OutcomeSide";
import type { OutcomeOrderExecutor } from "../executeOutcomeOrderTicket";
import type {
  AssessOutcomeOrderContext,
  OutcomeOrderDraft,
  OutcomeOrderIssueField,
  OutcomePlaceOrderVars,
} from "../OutcomeOrderAssessment";
import {
  OUTCOME_BLOCKED_RECEIPT,
  OUTCOME_WITHHELD_SUBMISSION,
  type OutcomeOrderReceipt,
  type OutcomeOrderTicketSubmitOutcome,
} from "../outcomeOrderFeedback";
import {
  reduceOutcomeOrderTicket,
  type OutcomeOrderTicketIntent,
} from "../outcomeOrderTicketReducer";
import {
  resolveOutcomeOrderTicket,
  type OutcomeOrderTicketFields,
  type OutcomeOrderTicketFooter,
} from "../resolveOutcomeOrderTicket";
import type { OutcomePlaceOrderBlocker } from "./outcomeOrderIssueRules";
import {
  clearOutcomeOrderTicketAttempt,
  dispatchOutcomeOrderTicket,
  markOutcomeOrderTicketAttempted,
  NOT_ATTEMPTED,
  outcomeOrderTicketState,
  readOutcomeOrderTicketDraft,
  type OutcomeOrderTicketAttempts,
} from "./outcomeOrderTicketState";
import type {
  OutcomePlaceOrderAction,
  OutcomePlaceOrderAttempt,
  UseOutcomePlaceOrderActionInput,
} from "./outcomePlaceOrderAction";
import type { OutcomeSubmissionReceipt } from "./outcomeSubmissionReceipt";

/**
 * 接收层即时值。余额与 mid 按 Yes / No 两侧都读进来：草稿所选侧（`outcomeSide`）是编辑态，
 * 由裁决与过渡按当前草稿取对应一侧，切侧不必等接收层重读。
 */
export interface OutcomeOrderTicketReceived {
  readonly market: OutcomeMarket;
  /** quoteToken（USDC / USDH）可用余额（买入用）。 */
  readonly availableQuote: BigNumber;
  /** 两侧 token 的可用持仓 share（卖出上限）。 */
  readonly availableShares: Readonly<Record<OutcomeSide, BigNumber>>;
  /** 两侧 coin 的 mid（allMids 直读，No 侧亦有独立 key）；未到即缺省。 */
  readonly mids: Readonly<Partial<Record<OutcomeSide, string>>>;
}

interface OutcomeTicketTypes {
  readonly draft: OutcomeOrderDraft;
  readonly attempted: OutcomeOrderTicketAttempts;
  readonly received: OutcomeOrderTicketReceived;
  readonly intent: OutcomeOrderTicketIntent;
  readonly dispatchOutcome: boolean;
  readonly fields: OutcomeOrderTicketFields;
  readonly code: OutcomePlaceOrderBlocker;
  readonly field: OutcomeOrderIssueField;
  readonly footer: OutcomeOrderTicketFooter;
  /** 暂无确认页（直接提交）。 */
  readonly confirmation: never;
  readonly vars: OutcomePlaceOrderVars;
  /**
   * 提交结果 = 交易写回执（ADR-0187）：内核分类，壳只呈现。`withheld` = 回执不属于当前编辑会话
   * （原 runtime 已离场 / 身份已换），不向新身份发布反馈。
   */
  readonly outcome: OutcomeOrderTicketSubmitOutcome;
  readonly payload: OutcomePlaceOrderAttempt;
}

export type OutcomeOrderTicketSnapshot = OrderTicketSnapshot<OutcomeTicketTypes>;

export type { OutcomeOrderTicketSubmitOutcome };

export type OutcomeOrderTicketController = OrderTicketControllerOf<
  OutcomeTicketTypes,
  Pick<
    OutcomeOrderTicketRuntime,
    "createAction" | "recoverUnknownOrder" | "recoveryStatus" | "visibleSubmission"
  >
>;

export interface OutcomeOrderTicketRuntimeInput extends Omit<
  OrderTicketRuntimeInput<OutcomeTicketTypes>,
  "execute"
> {
  /** 写口（签名者 / repository）是否装配；未装配 = `writerNotReady` 恒不可用。 */
  readonly writerReady: boolean;
  /**
   * 提交 / 重查 / 未决判定的唯一写侧依赖（`createOutcomeOrderExecutor`）。未决写尝试的变化须由
   * `subscribeInputs` 通知（账本订阅），裁决才会重算。
   */
  readonly executor: OutcomeOrderExecutor;
}

/** 草稿所选侧视角下的评估上下文。 */
function assessContextFor(
  received: OutcomeOrderTicketReceived,
  outcomeSide: OutcomeSide,
): AssessOutcomeOrderContext {
  const mid = received.mids[outcomeSide];
  return {
    market: received.market,
    availableQuote: received.availableQuote,
    availableShares: received.availableShares[outcomeSide],
    ...(mid !== undefined ? { mid } : {}),
  };
}

/** 换身份（市场 / 账户）= 清空价与量，方向、Yes/No、订单类型保留；已空的草稿保持引用。 */
function clearedDraft(draft: OutcomeOrderDraft): OutcomeOrderDraft {
  if (draft.sizeInput === "" && draft.valueInput === "" && draft.price === "") return draft;
  return reduceOutcomeOrderTicket(draft, { type: "clearAfterSubmit" }, null);
}

/**
 * 一个进程只编辑一份 outcome 草稿；离开的 runtime 不能再解释它或发起新请求。草稿不绑市场：
 * 市场归属随实例身份走，换市场 = 换身份 = 接管时清空。
 */
const OUTCOME_ORDER_TICKET: OrderTicketRuntimeSpec<OutcomeTicketTypes> = {
  slot: { active: undefined },
  editor: {
    subscribe: (listener) => outcomeOrderTicketState.subscribe(listener),
    readDraft: readOutcomeOrderTicketDraft,
    project: (_received, foreign) => {
      const { draft, attempted } = outcomeOrderTicketState.getState();
      return foreign
        ? { draft: clearedDraft(draft), attempted: NOT_ATTEMPTED }
        : { draft, attempted };
    },
    resetForIdentity: () =>
      outcomeOrderTicketState.setState({
        draft: clearedDraft(readOutcomeOrderTicketDraft()),
        attempted: NOT_ATTEMPTED,
      }),
    synchronize: () => undefined,
    dispatch: (intent, received) =>
      dispatchOutcomeOrderTicket(
        intent,
        assessContextFor(received, readOutcomeOrderTicketDraft().outcomeSide),
      ),
    unchanged: false,
    markAttempted: markOutcomeOrderTicketAttempted,
    clearAttempt: clearOutcomeOrderTicketAttempt,
  },
  // 受理收尾读回执的同一个 status，不另判（ADR-0187 决策 3）。
  isAccepted: (outcome) => outcome.status === "accepted",
  // `submit(side)` 对不可提交草稿的答复：未发出请求，折成 notSent 回执。
  blockedOutcome: () => OUTCOME_BLOCKED_RECEIPT,
  clearDraftOnAccept: true,
  confirmPayload: ({ side, verdict }) => ({ side, vars: verdict.vars }),
  // 写口未就绪 = 动作根本没有执行者 ⇒ 压过门 UI 恒禁用。
  isUnavailable: (reason) => reason.code === "writerNotReady",
};

export class OutcomeOrderTicketRuntime extends OrderTicketRuntime<OutcomeTicketTypes> {
  readonly recoveryStatus = createStore(() => ({ isPending: false }));
  /**
   * 对外可见的提交回执（SIGLA-1571）：只在与当前草稿 `side` / `outcomeSide` 一致时非 null；
   * 切走隐藏、切回再现；随本 runtime 实例生灭。壳订阅它画结果行 / 取重查主语。
   */
  readonly visibleSubmission = createStore<OutcomeSubmissionReceipt | null>(() => null);
  private readonly outcomeInput: OutcomeOrderTicketRuntimeInput;
  private recovery: Promise<OutcomeOrderTicketSubmitOutcome> | undefined;
  private readonly fees: { rates: OutcomeOrderFeeRates | undefined };
  /** 本实例内递增；`unavailable` 无 cloid 也发号。 */
  private nextSubmissionId = 1;
  /** 持有中的回执（含被草稿切走而隐藏的）；身份换实例即整份丢掉。 */
  private heldSubmission: OutcomeSubmissionReceipt | null = null;
  private stopDraftVisibility: (() => void) | undefined;

  constructor(input: OutcomeOrderTicketRuntimeInput) {
    const fees: { rates: OutcomeOrderFeeRates | undefined } = { rates: undefined };
    super(
      OUTCOME_ORDER_TICKET,
      {
        ...input,
        execute: async (vars) => {
          // 新一次提交：先清可见回执，等结果落定再发新号（与壳「点下单先清结果行」同序）。
          this.clearHeldSubmission();
          try {
            const receipt = await input.executor.execute(vars);
            // 迟到回执只属于原会话：不向新身份发布反馈。
            if (
              OUTCOME_ORDER_TICKET.slot.active === this &&
              input.isIdentityCurrent?.() !== false
            ) {
              this.publishSubmission(vars.side, vars.outcomeSide, receipt);
              return receipt;
            }
            return OUTCOME_WITHHELD_SUBMISSION;
          } finally {
            this.invalidateResolution();
            this.publish();
          }
        },
      },
      {
        resolve: (received, draft, attempted) =>
          resolveOutcomeOrderTicket({
            ...assessContextFor(received, draft.outcomeSide),
            draft,
            attempted,
            writerReady: input.writerReady,
            unresolved: {
              buy: input.executor.isUnresolved("buy", draft.outcomeSide),
              sell: input.executor.isUnresolved("sell", draft.outcomeSide),
            },
            ...(fees.rates ? { feeRates: fees.rates } : {}),
          }),
        // 未决写尝试不在接收层里：按草稿所选侧现读两向锁态入缓存键，锁变即重算裁决。
        key: (draft) =>
          `${input.executor.isUnresolved("buy", draft.outcomeSide)}:${input.executor.isUnresolved("sell", draft.outcomeSide)}`,
      },
    );
    this.fees = fees;
    this.outcomeInput = input;
  }

  /**
   * 活跃期订阅草稿：切 side / Yes·No 时重算可见性（隐藏或再现同一张回执）。
   * 退场即退订，避免模块级草稿 store 持有已废弃 runtime。
   */
  override activate(): () => void {
    const release = super.activate();
    this.stopDraftVisibility?.();
    this.stopDraftVisibility = outcomeOrderTicketState.subscribe(() =>
      this.syncVisibleSubmission(),
    );
    this.syncVisibleSubmission();
    return () => {
      this.stopDraftVisibility?.();
      this.stopDraftVisibility = undefined;
      release();
    };
  }

  /** 仍是唯一编辑器的持有者、身份与签名者都当前：重查才可发起、结果才可发布。 */
  private ownsCurrentSession(): boolean {
    const input = this.outcomeInput;
    return (
      OUTCOME_ORDER_TICKET.slot.active === this &&
      input.isIdentityCurrent?.() !== false &&
      input.isCurrent?.() !== false
    );
  }

  private clearHeldSubmission(): void {
    this.heldSubmission = null;
    this.syncVisibleSubmission();
  }

  /** 发一张新回执（新 `submissionId`）；主语取提交瞬间的 vars。 */
  private publishSubmission(
    side: OutcomeSubmissionReceipt["side"],
    outcomeSide: OutcomeSubmissionReceipt["outcomeSide"],
    receipt: OutcomeOrderReceipt,
  ): void {
    this.heldSubmission = {
      submissionId: this.nextSubmissionId++,
      side,
      outcomeSide,
      receipt,
    };
    this.syncVisibleSubmission();
  }

  /** 重查只替换结果字段，主语与 `submissionId` 不变。 */
  private updateHeldReceipt(receipt: OutcomeOrderReceipt): void {
    if (this.heldSubmission === null) return;
    this.heldSubmission = { ...this.heldSubmission, receipt };
    this.syncVisibleSubmission();
  }

  /**
   * 可见性：持有中的回执仅当草稿 `side` / `outcomeSide` 与提交主语一致时对外可见；
   * 切走 → null，切回 → 同一张（同 `submissionId`）。
   */
  private syncVisibleSubmission(): void {
    const held = this.heldSubmission;
    const draft = readOutcomeOrderTicketDraft();
    const next =
      held !== null && held.side === draft.side && held.outcomeSide === draft.outcomeSide
        ? held
        : null;
    if (this.visibleSubmission.getState() === next) return;
    this.visibleSubmission.setState(next);
  }

  /**
   * 显式重查只读原提交身份；本入口永不重新下单。结果是回执（ADR-0187）；`withheld` = 无可重查
   * 或原会话已离场，无回执可呈现。重查更新**同一张**提交回执，主语保持原提交。
   */
  recoverUnknownOrder = (): Promise<OutcomeOrderTicketSubmitOutcome> => {
    if (this.recovery) return this.recovery;
    if (!this.ownsCurrentSession()) return Promise.resolve(OUTCOME_WITHHELD_SUBMISSION);
    // 重查起点草稿：unknown 期间用户改过的草稿，受理后也不清。
    const draft = readOutcomeOrderTicketDraft();
    // 主语优先取持有回执（用户可能已切走又切回）；否则退回当前草稿（与未决锁同侧）。
    const side = this.heldSubmission?.side ?? draft.side;
    const outcomeSide = this.heldSubmission?.outcomeSide ?? draft.outcomeSide;
    this.recoveryStatus.setState({ isPending: true });
    this.recovery = this.outcomeInput.executor
      .recheck(side, outcomeSide)
      .then((receipt) => {
        // 迟到回读只更新原 session，不向新身份发布反馈。
        if (!this.ownsCurrentSession()) return OUTCOME_WITHHELD_SUBMISSION;
        if (receipt.status !== "withheld") {
          if (this.heldSubmission !== null) this.updateHeldReceipt(receipt);
          else this.publishSubmission(side, outcomeSide, receipt);
        }
        // 回读证实原单已受理：与直接受理走同一条受理收尾，否则表单仍留着同一笔，再点一次就是重复下单。
        this.settleSubmission(side, draft, receipt);
        return receipt;
      })
      .finally(() => {
        this.recovery = undefined;
        this.recoveryStatus.setState({ isPending: false });
        this.invalidateResolution();
        this.publish();
      });
    return this.recovery;
  };

  /**
   * HL 现货费率（`userFees.spotTakerRate`/`spotMakerRate`）——壳读到后推进来，Fee 行据此算本单
   * 实际适用费率。🔴 刻意走 setter 而不是构造输入：费率是异步到的**纯展示**值，若让它参与 runtime
   * 的构造依赖，费率落地那一刻整个票据会被重建（＝清掉用户正在填的草稿），镜像
   * `SpotOrderTicketRuntime.setConfirmationFeeRates` 同一条教训。
   */
  setFeeRates(next: OutcomeOrderFeeRates | undefined): void {
    // 按值比：壳每帧重建这个字面量，按引用比会让每帧都清一次缓存 + 重发布。
    if (
      this.fees.rates?.takerRate === next?.takerRate &&
      this.fees.rates?.makerRate === next?.makerRate
    )
      return;
    this.fees.rates = next;
    this.invalidateResolution();
    this.publish();
  }

  /** outcome 面无确认页：直接提交，确认 seam 恒放行。 */
  createAction(
    options: Omit<UseOutcomePlaceOrderActionInput, "ticket">,
    gate: Pick<TradingWriteIntentControl, "gateKind" | "guard" | "captureReadiness">,
    publication?: OrderTicketPublication<OutcomeTicketTypes>,
  ): OutcomePlaceOrderAction {
    return {
      ...this.composePlaceOrderAction(
        {
          ...options,
          confirmBeforeOrder: false,
          requestConfirmation: () => Promise.resolve(true),
        },
        gate,
        publication,
        createTradingWriteAction,
      ),
      unresolved: this.outcomeInput.executor.unresolvedControl(
        options.side,
        () => readOutcomeOrderTicketDraft().outcomeSide,
      ),
    };
  }
}
