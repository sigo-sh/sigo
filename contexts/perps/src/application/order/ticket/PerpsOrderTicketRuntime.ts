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

import type { OrderConfirmation } from "../../../domain/calculators/orderConfirmationSummary";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { OrderDraftVars } from "../../../domain/value-objects/orderIntent";
import type {
  OrderDraftBlocker,
  OrderDraftIssueField,
} from "../../../domain/value-objects/orderIssue";
import type { PerpsOrderReceipt } from "../submit/orderFeedback";
import { PERPS_WITHHELD_RECHECK, type PerpsRecheckOutcome } from "../submit/orderReceipt";
import { ticketWriteTarget, unresolvedControlOf } from "../submit/unresolvedAttempt";
import { createTicketCalculations } from "./createTicketCalculations";
import {
  clearOrderTicketAttempt,
  dispatchOrderTicket,
  markOrderTicketAttempted,
  NOT_ATTEMPTED,
  orderTicketState,
  readOrderTicketDraft,
  synchronizeOrderTicketMarket,
  type OrderTicketAttempts,
} from "./orderTicketState";
import type { PerpsOrderTicketFooter } from "./perpsOrderFooter";
import { synchronizePerpsOrderTicketMarket } from "./perpsOrderTicketPriceDefault";
import {
  createPerpsOrderTicketTransitionContext,
  resetPerpsOrderTicketForMarket,
  type PerpsOrderTicketDispatchOutcome,
  type PerpsOrderTicketIntent,
} from "./perpsOrderTicketReducer";
import type {
  PerpsPlaceOrderAction,
  PerpsPlaceOrderActionInput,
  PerpsPlaceOrderConfirmPayload,
} from "./perpsPlaceOrderAction";
import {
  accountForTicketCalculation,
  isPositionUnknown,
  resolveOrderTicket,
  type PerpsOrderTicketFields,
  type ResolvePerpsOrderTicketInput,
} from "./resolveOrderTicket";

type PerpsTicketReceived = Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">;

interface PerpsTicketTypes {
  readonly draft: OrderDraft;
  readonly attempted: OrderTicketAttempts;
  readonly received: PerpsTicketReceived;
  readonly intent: PerpsOrderTicketIntent;
  readonly dispatchOutcome: PerpsOrderTicketDispatchOutcome;
  readonly fields: PerpsOrderTicketFields;
  readonly code: OrderDraftBlocker;
  readonly field: OrderDraftIssueField;
  readonly footer: PerpsOrderTicketFooter;
  readonly confirmation: OrderConfirmation;
  readonly vars: OrderDraftVars;
  /** 提交结果 = 交易写回执（ADR-0187）：内核分类，壳只呈现。 */
  readonly outcome: PerpsOrderReceipt;
  readonly payload: PerpsPlaceOrderConfirmPayload;
}

export type PerpsOrderTicketSnapshot = OrderTicketSnapshot<PerpsTicketTypes>;

export type PerpsOrderTicketController = OrderTicketControllerOf<
  PerpsTicketTypes,
  Pick<PerpsOrderTicketRuntime, "createAction" | "recoverUnknownOrder" | "recoveryStatus">
>;

export interface PerpsOrderTicketRuntimeInput extends OrderTicketRuntimeInput<PerpsTicketTypes> {
  /**
   * 当前会话的未决写尝试（ADR-0204）：成品写动作据此附该侧的解除控制。缺省 = 未接账本，控制空转。
   */
  readonly unresolved?: UnresolvedAttemptLedger;
  /**
   * 显式重查该侧票据写目标上的未知单（`recheckOrderForReceipt`）：只回读原 cloid，永不重发；得出
   * 结论即解除未决写尝试。缺省 = 无回读入口，重查恒 `withheld`（只能「我已核实」）。
   */
  readonly recheck?: (side: OrderSide) => Promise<PerpsRecheckOutcome>;
}

function marketInput(received: PerpsTicketReceived) {
  return {
    market: received.market,
    ...(received.mid !== undefined ? { mid: received.mid } : {}),
  };
}

/** 一个进程只编辑一份永续草稿；离开的 runtime 不能再解释它或发起新请求。 */
const PERPS_ORDER_TICKET: OrderTicketRuntimeSpec<PerpsTicketTypes> = {
  slot: { active: undefined },
  editor: {
    subscribe: (listener) => orderTicketState.subscribe(listener),
    readDraft: readOrderTicketDraft,
    project: (received, foreign) => {
      const state = orderTicketState.getState();
      const scoped = foreign
        ? {
            ...state,
            draft: resetPerpsOrderTicketForMarket(state.draft),
            attempted: NOT_ATTEMPTED,
            marketCoin: null,
            priceSource: null,
          }
        : state;
      const { draft } = synchronizePerpsOrderTicketMarket(scoped, marketInput(received));
      return { draft, attempted: scoped.attempted };
    },
    resetForIdentity: () =>
      orderTicketState.setState({
        draft: resetPerpsOrderTicketForMarket(readOrderTicketDraft()),
        attempted: NOT_ATTEMPTED,
        marketCoin: null,
        priceSource: null,
      }),
    synchronize: (received) => synchronizeOrderTicketMarket(marketInput(received)),
    dispatch: (intent, received) => {
      const account = accountForTicketCalculation(received.accountReadState);
      return dispatchOrderTicket(
        intent,
        createPerpsOrderTicketTransitionContext({
          market: received.market,
          leverage: received.leverage,
          marginMode: received.marginMode,
          canUseTradingMode:
            received.accountReadState.status === "unavailable" ||
            received.isTradingModeAuthoritative,
          ...(account ? { account } : {}),
          ...(received.capacity ? { capacity: received.capacity } : {}),
          ...(received.mid !== undefined ? { mid: received.mid } : {}),
          ...(received.mark !== undefined ? { mark: received.mark } : {}),
          ...(received.dexPosition ? { dexPosition: received.dexPosition } : {}),
          // 显示侧上限按「未知」算时，% 预设等意图换算也不得读陈旧持仓（SIG-183）。
          ...(isPositionUnknown(received.positionFreshness) ? { positionUnknown: true } : {}),
        }),
      );
    },
    unchanged: { status: "accepted", changed: false, inputFields: [] },
    markAttempted: markOrderTicketAttempted,
    clearAttempt: clearOrderTicketAttempt,
  },
  isAccepted: (outcome) => outcome.status === "accepted",
  // `submit(side)` 对不可提交草稿的答复：未发出请求，折成 notSent 回执。
  blockedOutcome: () => ({
    status: "notSent",
    finality: "failed",
    tone: "error",
    code: "ticket.blocked",
    params: {},
  }),
  // 永续受理后保留草稿，只清该侧尝试位（现货会清空输入）。
  clearDraftOnAccept: false,
  confirmPayload: ({ side, resolution, verdict }) => ({
    side,
    market: verdict.vars.market,
    confirmation: requireOrderConfirmation(verdict.confirmation),
    fields: resolution.fields,
    verdict,
  }),
};

export class PerpsOrderTicketRuntime extends OrderTicketRuntime<PerpsTicketTypes> {
  readonly recoveryStatus = createStore(() => ({ isPending: false }));
  private readonly perpsInput: PerpsOrderTicketRuntimeInput;
  private recovery: Promise<PerpsRecheckOutcome> | undefined;

  constructor(input: PerpsOrderTicketRuntimeInput) {
    const calculations = createTicketCalculations();
    super(PERPS_ORDER_TICKET, input, {
      resolve: (received, draft, attempted) =>
        resolveOrderTicket({ ...received, draft, attempted }, calculations),
    });
    this.perpsInput = input;
  }

  /** 仍是唯一编辑器的持有者、身份与签名者都当前：重查才可发起、结果才可发布。 */
  private ownsCurrentSession(): boolean {
    const input = this.perpsInput;
    return (
      PERPS_ORDER_TICKET.slot.active === this &&
      input.isIdentityCurrent?.() !== false &&
      input.isCurrent?.() !== false
    );
  }

  /**
   * 显式重查该侧（缺省 = 草稿当前方向）票据上的未知单（ADR-0204 修订）：只读原提交身份，本入口永不
   * 重新下单。结果是回执；`withheld` = 无可重查或原会话已离场，无回执可呈现。
   */
  recoverUnknownOrder = (side?: OrderSide): Promise<PerpsRecheckOutcome> => {
    if (this.recovery) return this.recovery;
    const { recheck } = this.perpsInput;
    if (recheck === undefined || !this.ownsCurrentSession()) {
      return Promise.resolve(PERPS_WITHHELD_RECHECK);
    }
    // 重查起点草稿：受理收尾按它判断草稿是否被改过。
    const draft = readOrderTicketDraft();
    const target = side ?? draft.side;
    this.recoveryStatus.setState({ isPending: true });
    this.recovery = recheck(target)
      .then((outcome) => {
        // 迟到回读只更新原 session，不向新身份发布反馈。
        if (!this.ownsCurrentSession() || outcome.status === "withheld") {
          return PERPS_WITHHELD_RECHECK;
        }
        // 回读证实原单已受理：与直接受理走同一条受理收尾。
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
    options: Omit<PerpsPlaceOrderActionInput, "ticket">,
    gate: TradingWriteIntentControl,
    publication?: OrderTicketPublication<PerpsTicketTypes>,
  ): PerpsPlaceOrderAction {
    const { unresolved: ledger, read } = this.perpsInput;
    return {
      ...this.composePlaceOrderAction(options, gate, publication, createTradingWriteAction),
      // 票据写目标 = 本市场 × 该侧（与提交登记同一条规则）。
      unresolved: unresolvedControlOf(
        ledger === undefined
          ? undefined
          : { ledger, target: ticketWriteTarget(read().market.coin, options.side) },
      ),
    };
  }
}
