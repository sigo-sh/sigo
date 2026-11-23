import { createStore } from "zustand/vanilla";

import type { TradingWriteIntentControl, UnresolvedAttemptLedger } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";
import {
  OrderTicketRuntime,
  requireOrderConfirmation,
  type OrderTicketControllerOf,
  type OrderTicketPublication,
  type OrderTicketRuntimeInput,
  type OrderTicketRuntimeSpec,
  type OrderTicketSnapshot,
} from "@sigla/trading-kernel";

import type { SpotOrderConfirmation } from "../../../domain/calculators/spotOrderConfirmation";
import type { SpotOrderConfirmationFeeRates } from "../../../domain/calculators/spotOrderFee";
import type { Side } from "../../../infrastructure/SpotExchangeRepository";
import {
  createSpotTicketResolver,
  resolveSpotOrderTicket,
  type ResolveSpotOrderTicketInput,
  type SpotOrderTicketBlocker,
  type SpotOrderTicketFields,
  type SpotOrderTicketFooter,
  type SpotOrderTicketVars,
} from "../resolveSpotOrderTicket";
import type { SpotOrderDraft, SpotOrderIssueField } from "../SpotOrderAssessment";
import {
  SPOT_BLOCKED_RECEIPT,
  SPOT_WITHHELD_RECHECK,
  type SpotOrderReceipt,
  type SpotRecheckOutcome,
} from "../spotOrderFeedback";
import { synchronizeSpotOrderTicketMarket } from "../spotOrderTicketMarket";
import {
  createSpotOrderTicketTransitionContext,
  resetSpotOrderTicketForMarket,
  type SpotOrderTicketDispatchOutcome,
  type SpotOrderTicketIntent,
} from "../spotOrderTicketReducer";
import {
  clearSpotOrderTicketAttempt,
  dispatchSpotOrderTicket,
  markSpotOrderTicketAttempted,
  NOT_ATTEMPTED,
  readSpotOrderTicketDraft,
  spotOrderTicketState,
  synchronizeSpotOrderTicketMarketDraft,
  type SpotOrderTicketAttempts,
} from "../spotOrderTicketState";
import type {
  SpotPlaceOrderAction,
  SpotPlaceOrderConfirmPayload,
  UseSpotPlaceOrderActionInput,
} from "../spotPlaceOrderAction";
import { spotTicketWriteTarget, spotUnresolvedControlOf } from "../spotUnresolvedAttempt";

type SpotTicketReceived = Omit<ResolveSpotOrderTicketInput, "draft" | "attempted" | "writerReady">;

interface SpotTicketTypes {
  readonly draft: SpotOrderDraft;
  readonly attempted: SpotOrderTicketAttempts;
  readonly received: SpotTicketReceived;
  readonly intent: SpotOrderTicketIntent;
  readonly dispatchOutcome: SpotOrderTicketDispatchOutcome;
  readonly fields: SpotOrderTicketFields;
  readonly code: SpotOrderTicketBlocker;
  readonly field: SpotOrderIssueField;
  readonly footer: SpotOrderTicketFooter;
  readonly confirmation: SpotOrderConfirmation;
  readonly vars: SpotOrderTicketVars;
  /** 提交结果 = 交易写回执（ADR-0187）：内核分类，壳只呈现。 */
  readonly outcome: SpotOrderReceipt;
  readonly payload: SpotPlaceOrderConfirmPayload;
}

export type SpotOrderTicketSnapshot = OrderTicketSnapshot<SpotTicketTypes>;

export type SpotOrderTicketController = OrderTicketControllerOf<
  SpotTicketTypes,
  Pick<SpotOrderTicketRuntime, "createAction" | "recoverUnknownOrder" | "recoveryStatus">
>;

export interface SpotOrderTicketRuntimeInput extends OrderTicketRuntimeInput<SpotTicketTypes> {
  readonly isWriterReady: (kind: SpotOrderTicketVars["kind"]) => boolean;
  /**
   * 当前会话的未决写尝试（ADR-0204）：成品写动作据此附该侧的解除控制。缺省 = 未接账本，控制空转。
   */
  readonly unresolved?: UnresolvedAttemptLedger;
  /**
   * 显式重查本市场该侧票据上的未知单（`createSpotTicketExecutor().recheck`）：只回读原 cloid，永不
   * 重发；得出结论即解除未决写尝试。缺省 = 无回读入口，重查恒 `withheld`（只能「我已核实」）。
   */
  readonly recheck?: (side: Side) => Promise<SpotRecheckOutcome>;
}

function marketInput(received: SpotTicketReceived) {
  return {
    market: received.market,
    ...(received.mid !== undefined ? { mid: received.mid } : {}),
  };
}

/** 一个进程只编辑一份现货草稿；离开的 runtime 不能再解释它或发起新请求。 */
const SPOT_ORDER_TICKET: OrderTicketRuntimeSpec<SpotTicketTypes> = {
  slot: { active: undefined },
  editor: {
    subscribe: (listener) => spotOrderTicketState.subscribe(listener),
    readDraft: readSpotOrderTicketDraft,
    project: (received, foreign) => {
      const state = spotOrderTicketState.getState();
      const scoped = foreign
        ? {
            ...state,
            draft: resetSpotOrderTicketForMarket(state.draft),
            attempted: NOT_ATTEMPTED,
            marketCoin: null,
            priceSource: null,
          }
        : state;
      const synchronized = synchronizeSpotOrderTicketMarket(scoped, marketInput(received));
      // 投影换市场 = 草稿重置，尝试随之作废；同市场的 mid 预填不动尝试位（与 store 同步同口径）。
      const attempted =
        synchronized.marketCoin === scoped.marketCoin ? scoped.attempted : NOT_ATTEMPTED;
      return { draft: synchronized.draft, attempted };
    },
    resetForIdentity: () =>
      spotOrderTicketState.setState({
        draft: resetSpotOrderTicketForMarket(readSpotOrderTicketDraft()),
        attempted: NOT_ATTEMPTED,
        marketCoin: null,
        priceSource: null,
      }),
    synchronize: (received) => synchronizeSpotOrderTicketMarketDraft(marketInput(received)),
    dispatch: (intent, received) =>
      dispatchSpotOrderTicket(intent, createSpotOrderTicketTransitionContext(received)),
    unchanged: { status: "accepted", changed: false, inputFields: [] },
    markAttempted: markSpotOrderTicketAttempted,
    clearAttempt: clearSpotOrderTicketAttempt,
  },
  // 受理收尾读回执的同一个 status，不另判（ADR-0187 决策 3）。
  isAccepted: (outcome) => outcome.status === "accepted",
  // `submit(side)` 对不可提交草稿的答复：未发出请求，折成 notSent 回执。
  blockedOutcome: () => SPOT_BLOCKED_RECEIPT,
  clearDraftOnAccept: true,
  confirmPayload: ({ side, verdict }) => ({
    side,
    market: verdict.vars.market,
    confirmation: requireOrderConfirmation(verdict.confirmation),
  }),
  // 写口未就绪 = 动作根本没有执行者 ⇒ 压过门 UI 恒禁用。
  isUnavailable: (reason) => reason.code === "writerNotReady",
};

export class SpotOrderTicketRuntime extends OrderTicketRuntime<SpotTicketTypes> {
  readonly recoveryStatus = createStore(() => ({ isPending: false }));
  private readonly fees: { rates: SpotOrderConfirmationFeeRates | undefined };
  private readonly spotInput: SpotOrderTicketRuntimeInput;
  private recovery: Promise<SpotRecheckOutcome> | undefined;

  constructor(input: SpotOrderTicketRuntimeInput) {
    const calculations = createSpotTicketResolver();
    const fees: { rates: SpotOrderConfirmationFeeRates | undefined } = { rates: undefined };
    super(SPOT_ORDER_TICKET, input, {
      key: (draft) => input.isWriterReady(draft.orderType),
      resolve: (received, draft, attempted) =>
        resolveSpotOrderTicket(
          {
            ...received,
            draft,
            attempted,
            writerReady: input.isWriterReady(draft.orderType),
            ...(fees.rates ? { feeRates: fees.rates } : {}),
          },
          calculations,
        ),
    });
    this.fees = fees;
    this.spotInput = input;
  }

  /**
   * 现货费率档（HL `userFees` 的 spot 两档）——壳读到后推进来，确认投影据此算本单预估费用。
   *
   * 🔴 刻意走 setter 而不是 `input.read()` 的一部分：费率是异步到的**纯展示**值，
   * 若让它参与 runtime 的构造依赖，费率落地那一刻整个票据会被重建（＝清掉用户正在填的草稿）。
   */
  setConfirmationFeeRates(next: SpotOrderConfirmationFeeRates | undefined): void {
    // 按值比：壳每帧重建这个字面量，按引用比会让每帧都清一次缓存 + 重发布。
    if (
      this.fees.rates?.takerRate === next?.takerRate &&
      this.fees.rates?.makerRate === next?.makerRate
    )
      return;
    this.fees.rates = next;
    // 费率进的是裁决结果（confirmation），旧的缓存结果因此失效。
    this.invalidateResolution();
    this.publish();
  }

  /** 仍是唯一编辑器的持有者、身份与签名者都当前：重查才可发起、结果才可发布。 */
  private ownsCurrentSession(): boolean {
    const input = this.spotInput;
    return (
      SPOT_ORDER_TICKET.slot.active === this &&
      input.isIdentityCurrent?.() !== false &&
      input.isCurrent?.() !== false
    );
  }

  /**
   * 显式重查该侧（缺省 = 草稿当前方向）票据上的未知单（ADR-0204 修订）：只读原提交身份，本入口永不
   * 重新下单。结果是回执；`withheld` = 无可重查或原会话已离场，无回执可呈现。
   */
  recoverUnknownOrder = (side?: Side): Promise<SpotRecheckOutcome> => {
    if (this.recovery) return this.recovery;
    const { recheck } = this.spotInput;
    if (recheck === undefined || !this.ownsCurrentSession()) {
      return Promise.resolve(SPOT_WITHHELD_RECHECK);
    }
    // 重查起点草稿：unknown 期间用户改过的草稿，受理后也不清。
    const draft = readSpotOrderTicketDraft();
    const target = side ?? draft.side;
    this.recoveryStatus.setState({ isPending: true });
    this.recovery = recheck(target)
      .then((outcome) => {
        // 迟到回读只更新原 session，不向新身份发布反馈。
        if (!this.ownsCurrentSession() || outcome.status === "withheld") {
          return SPOT_WITHHELD_RECHECK;
        }
        // 回读证实原单已受理：与直接受理走同一条受理收尾（清草稿），否则表单仍留着同一笔，再点一次
        // 就是重复下单。
        this.settleSubmission(target, draft, outcome);
        return outcome;
      })
      .finally(() => {
        this.recovery = undefined;
        this.recoveryStatus.setState({ isPending: false });
        this.invalidateResolution();
        this.publish();
      });
    return this.recovery;
  };

  createAction(
    options: Omit<UseSpotPlaceOrderActionInput, "ticket">,
    gate: Pick<TradingWriteIntentControl, "gateKind" | "guard" | "captureReadiness">,
    publication?: OrderTicketPublication<SpotTicketTypes>,
  ): SpotPlaceOrderAction {
    const { unresolved: ledger, read } = this.spotInput;
    return {
      ...this.composePlaceOrderAction(options, gate, publication, createTradingWriteAction),
      // 票据写目标 = 本市场 × 该侧（与提交登记同一条规则）。
      unresolved: spotUnresolvedControlOf(
        ledger,
        spotTicketWriteTarget(read().market, options.side),
      ),
    };
  }
}
