import { createStore, type StoreApi } from "zustand/vanilla";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  createDisplayPublisher,
  createInputDemand,
  dataOnlyDemand,
  type DisplayPublisher,
  type DisplaySnapshotSource,
  type InputDemand,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import { reuseTicketResult } from "./reuseTicketResult";
import type { Issue, OrderTicketSide, SideVerdict, SubmitAttempt } from "./types";

/**
 * 下单票运行时（ADR-0107 / ADR-0115 / ADR-0130）的跨市场机制：唯一编辑器所有权、展示 / 数据需求
 * 分离、裁决缓存与引用复用、同步提交所有权、成品下单写动作的组装。
 *
 * 机制下沉、状态不下沉（ADR-0031 判据）：草稿 store、市场同步、裁决规则、提交语义都由各交易
 * context 经 `OrderTicketEditor` / `OrderTicketResolver` 注入，「同一时刻只有一份草稿在编辑」的
 * 槽位也随 spec 归各 context 自持。kernel 不认识任何市场字段，也不依赖 account：写动作工厂由
 * context 在 `composePlaceOrderAction` 时传入。
 */

/** 一张票的类型参数束：用一个参数承载全部市场专属类型，免得每个签名拖一串泛型。 */
export interface OrderTicketRuntimeTypes {
  readonly draft: unknown;
  readonly attempted: unknown;
  /** 接收层即时值（`input.read()` 的返回）。 */
  readonly received: unknown;
  readonly intent: { readonly type: string };
  readonly dispatchOutcome: unknown;
  readonly fields: unknown;
  readonly code: unknown;
  readonly field: unknown;
  readonly footer: unknown;
  readonly confirmation: unknown;
  readonly vars: unknown;
  /** `input.execute` 的结果（交易所 / Chase 的回执；`submit` 另加 `blocked` 分支）。 */
  readonly outcome: object;
  /** 冻结给确认框与 `run()` 结果的确认载荷。 */
  readonly payload: object;
}

export type OrderTicketSubmissionPhase = "confirming" | "reconciling";

/** runtime 自己会发出的两条编辑意图；各市场的意图联合都包含它们（基础 intent）。 */
export type OrderTicketRuntimeIntent =
  | { readonly type: "chooseSide"; readonly side: OrderTicketSide }
  | { readonly type: "clearAfterSubmit" };

export type OrderTicketVerdictOf<T extends OrderTicketRuntimeTypes> = SideVerdict<
  T["code"],
  T["field"],
  T["footer"],
  T["confirmation"],
  T["vars"]
>;

export type OrderTicketAttemptOf<T extends OrderTicketRuntimeTypes> = SubmitAttempt<
  T["code"],
  T["field"]
>;

export interface OrderTicketResolution<T extends OrderTicketRuntimeTypes> {
  readonly fields: T["fields"];
  readonly buy: OrderTicketVerdictOf<T>;
  readonly sell: OrderTicketVerdictOf<T>;
  /** 对不可提交草稿的一次尝试该聚焦哪格、亮哪条（runtime 私有，不进展示快照）。 */
  readonly attempts: Readonly<Record<OrderTicketSide, OrderTicketAttemptOf<T> | null>>;
}

export interface OrderTicketSnapshot<T extends OrderTicketRuntimeTypes> {
  readonly fields: T["fields"];
  readonly buy: OrderTicketVerdictOf<T>;
  readonly sell: OrderTicketVerdictOf<T>;
  readonly isPending: boolean;
  readonly isSubmitting: boolean;
  readonly submissionPhase: OrderTicketSubmissionPhase | null;
}

/** 不可提交草稿的一次提交：只置尝试位，不发请求。 */
export interface OrderTicketBlockedOutcome<Code> {
  readonly status: "blocked";
  readonly reason: Code;
}

export type OrderTicketSubmitOutcomeOf<T extends OrderTicketRuntimeTypes> =
  T["outcome"] | OrderTicketBlockedOutcome<T["code"]>;

export interface OrderTicketControllerOf<T extends OrderTicketRuntimeTypes, Runtime> {
  readonly display: DisplaySnapshotSource<OrderTicketSnapshot<T>>;
  readonly dispatch: (intent: T["intent"]) => T["dispatchOutcome"];
  readonly submit: (side: OrderTicketSide) => Promise<OrderTicketSubmitOutcomeOf<T>>;
  /** 成品写动作的组装口（各 context 的 `createAction`）；壳经 `headless/actions` 消费。 */
  readonly runtime: Runtime;
}

/**
 * 模块级草稿 store 的 adapter（各 context 一份）。草稿与尝试位的形状、换市场规则、过渡上下文
 * 都是市场专属知识；runtime 只经这一组读写口碰草稿。
 */
export interface OrderTicketEditor<T extends OrderTicketRuntimeTypes> {
  /** 草稿 / 尝试位变更通知；活跃实例据此同步发布编辑。 */
  readonly subscribe: (listener: () => void) => () => void;
  readonly readDraft: () => T["draft"];
  /**
   * 本实例视角下的草稿与尝试位（纯，不写 store）。`foreign` = 编辑器仍归另一身份：投影成接管后
   * 的重置草稿，首次发布不必等接管。
   */
  readonly project: (
    received: T["received"],
    foreign: boolean,
  ) => { readonly draft: T["draft"]; readonly attempted: T["attempted"] };
  /** 接管编辑器：把上一身份的草稿重置成本身份的起点。 */
  readonly resetForIdentity: () => void;
  /** 把接收层的市场归属落库到草稿。 */
  readonly synchronize: (received: T["received"]) => void;
  readonly dispatch: (
    intent: T["intent"] | OrderTicketRuntimeIntent,
    received: T["received"],
  ) => T["dispatchOutcome"];
  /** 离开的实例收到编辑时的固定答复（未改变草稿）。 */
  readonly unchanged: T["dispatchOutcome"];
  readonly markAttempted: (side: OrderTicketSide) => void;
  readonly clearAttempt: (side: OrderTicketSide) => void;
}

/** 「一个进程只编辑一份草稿」的槽位；各 context 一个，随 spec 持有。 */
export interface OrderTicketEditorSlot<T extends OrderTicketRuntimeTypes> {
  active: OrderTicketRuntime<T> | undefined;
}

export interface OrderTicketRuntimeSpec<T extends OrderTicketRuntimeTypes> {
  readonly editor: OrderTicketEditor<T>;
  readonly slot: OrderTicketEditorSlot<T>;
  /** 交易所受理（含 Chase 起跑）：清掉该侧尝试位。 */
  readonly isAccepted: (outcome: T["outcome"]) => boolean;
  /** 受理后若草稿未被改动，清空输入（`clearAfterSubmit`）。 */
  readonly clearDraftOnAccept: boolean;
  /**
   * 冻结本次尝试的载荷。有确认页的市场经 `requireOrderConfirmation` 取确认投影；无确认页的市场
   * （outcome 直接提交）`confirmation` 恒为 null，载荷只冻结下单变量。
   */
  readonly confirmPayload: (input: {
    readonly side: OrderTicketSide;
    readonly resolution: OrderTicketResolution<T>;
    readonly verdict: Extract<OrderTicketVerdictOf<T>, { readonly canSubmit: true }>;
  }) => T["payload"];
  /** 动作根本没有执行者（如写口未就绪）：压过门 UI 恒禁用（ADR-0108 `unavailable`）。 */
  readonly isUnavailable?: (reason: Issue<T["code"], T["field"]>) => boolean;
  /**
   * `submit(side)` 对不可提交草稿的答复（ADR-0187）：提供则把「被挡」折成该市场的回执
   * （如 `notSent` / `ticket.blocked`），不提供则回 kernel 通用的 `{status:"blocked"}`。
   */
  readonly blockedOutcome?: (reason: T["code"]) => T["outcome"];
}

/** 每个实例一份：裁决计算可以带实例私有的缓存与依赖。 */
export interface OrderTicketResolver<T extends OrderTicketRuntimeTypes> {
  /** `received` / 草稿 / 尝试位之外仍会改变裁决的值（按 `Object.is` 比较）。 */
  readonly key?: (draft: T["draft"]) => unknown;
  readonly resolve: (
    received: T["received"],
    draft: T["draft"],
    attempted: T["attempted"],
  ) => OrderTicketResolution<T>;
}

export interface OrderTicketRuntimeInput<T extends OrderTicketRuntimeTypes> {
  readonly identity: string;
  readonly retainInputs?: () => () => void;
  readonly subscribeInputs?: (listener: () => void) => () => void;
  /** 会话代次令牌（按引用比较）：只决定提交所有权是否沿用，不决定草稿归属（SIGLA-1120）。 */
  readonly identityGeneration?: object;
  readonly isIdentityCurrent?: () => boolean;
  readonly isCurrent?: () => boolean;
  /** 读取接收层即时值；闭包只捕获稳定依赖和本实例身份。 */
  readonly read: () => T["received"];
  readonly execute: (
    vars: T["vars"],
    phase: (phase: OrderTicketSubmissionPhase) => void,
  ) => Promise<T["outcome"]>;
}

/** 写动作工厂的入参形状（account `createTradingWriteAction` 结构兼容，kernel 不依赖 account）。 */
export type OrderTicketWriteVerdict<Result, Reason> =
  | { readonly canRun: true; readonly run: () => Promise<Result> }
  | {
      readonly canRun: false;
      readonly reason: Reason;
      readonly attemptable?: boolean;
      readonly unavailable?: boolean;
    };

export interface OrderTicketWriteGate<GateKind> {
  readonly gateKind: GateKind;
  readonly guard: () => boolean;
  readonly captureReadiness?: () => {
    readonly isCurrent: () => boolean;
    readonly release: () => void;
  };
}

export interface OrderTicketWriteActionInput<GateKind, Result, Reason> {
  readonly gateKind: GateKind;
  readonly guard: () => boolean;
  readonly verdict: OrderTicketWriteVerdict<Result, Reason>;
  readonly isPending: boolean;
  readonly presentation?: {
    readonly verdict: OrderTicketWriteVerdict<Result, Reason>;
    readonly isPending: boolean;
  };
  readonly pending?: { readonly acquire: () => boolean; readonly release: () => void };
  /** 写意图门的租约（在途写动作计数的来源）——必填键，与 account 纯核同形。 */
  readonly captureReadiness:
    | (() => {
        readonly isCurrent: () => boolean;
        readonly release: () => void;
      })
    | undefined;
  readonly prepare?: () => {
    readonly confirm: () => Promise<boolean>;
    readonly isCurrent: () => boolean;
    readonly confirmationRequested?: () => boolean;
  };
}

export interface OrderTicketWriteActionLike {
  readonly run: () => Promise<
    | {
        readonly ran: false;
        readonly reason?: {
          readonly kind: string;
          readonly cause?: { readonly kind: string };
        };
      }
    | { readonly ran: true }
  >;
}

/**
 * 成品下单动作的装配入参（ADR-0187）：内核跑完提交并分类成回执，`run()` 直接返回
 * `T["outcome"]`（回执）+ 本次尝试冻结的载荷；壳只呈现，不再提供执行适配器。
 */
export interface OrderTicketPlaceOrderOptions<T extends OrderTicketRuntimeTypes> {
  readonly side: OrderTicketSide;
  /** 「下单前确认」开关（由壳读入，context 不反向依赖设置包）。 */
  readonly confirmBeforeOrder: boolean;
  readonly requestConfirmation: (pending: T["payload"]) => Promise<boolean>;
}

/** 已发布的逐侧按钮态：Compiler 依赖真实的展示发布；提交时仍读取接收层与同步锁。 */
export type OrderTicketPublication<T extends OrderTicketRuntimeTypes> = Pick<
  OrderTicketVerdictOf<T>,
  "button" | "reason"
> & { readonly isPending: boolean };

/** 每个结果分支都带本次尝试冻结的确认载荷。 */
export type WithOrderTicketAttempt<Outcome, Payload> = Outcome & { readonly attempt: Payload };

/** 有确认页的市场：可提交裁决必须带确认投影（缺失是裁决实现的 bug，不是用户态）。 */
export function requireOrderConfirmation<Confirmation>(
  confirmation: Confirmation | null | undefined,
): Confirmation {
  if (confirmation === null || confirmation === undefined)
    throw new Error("Submittable order verdict must carry a confirmation");
  return confirmation;
}

interface OrderTicketStatus {
  readonly owner: object | null;
  readonly pending: boolean;
  readonly executing: boolean;
  readonly phase: OrderTicketSubmissionPhase | null;
}

const IDLE_STATUS: OrderTicketStatus = {
  owner: null,
  pending: false,
  executing: false,
  phase: null,
};

export class OrderTicketRuntime<T extends OrderTicketRuntimeTypes> {
  readonly status: StoreApi<OrderTicketStatus>;
  readonly display: DisplayPublisher<OrderTicketSnapshot<T>>;
  readonly controller: OrderTicketControllerOf<T, this>;
  private revision = 0;
  private owner: object | undefined;
  private live = false;
  private hasActivated = false;
  private demand: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;
  private stopListeners: (() => void) | undefined;
  private releaseInputs: (() => void) | undefined;
  private readonly inputDemand: InputDemand;
  private previousResult: OrderTicketResolution<T> | undefined;
  private cached:
    | {
        readonly received: T["received"];
        readonly draft: T["draft"];
        readonly attempted: T["attempted"];
        readonly key: unknown;
        readonly result: OrderTicketResolution<T>;
      }
    | undefined;
  private displaySnapshot: OrderTicketSnapshot<T> | undefined;

  private readonly spec: OrderTicketRuntimeSpec<T>;
  private readonly input: OrderTicketRuntimeInput<T>;
  private readonly resolver: OrderTicketResolver<T>;

  constructor(
    spec: OrderTicketRuntimeSpec<T>,
    input: OrderTicketRuntimeInput<T>,
    resolver: OrderTicketResolver<T>,
  ) {
    this.spec = spec;
    this.input = input;
    this.resolver = resolver;
    const active = spec.slot.active;
    this.status = active?.sharesSubmitOwnership(input)
      ? active.status
      : createStore(() => IDLE_STATUS);
    this.display = createDisplayPublisher(this.snapshot());
    this.inputDemand = createInputDemand(
      { retain: input.retainInputs, watch: input.subscribeInputs },
      () => this.refresh(),
    );
    this.controller = {
      display: this.display,
      dispatch: this.dispatch,
      submit: this.submit,
      runtime: this,
    };
  }

  /**
   * 两条判据分开（SIGLA-1120）：草稿归属只看 `identity` 串（交易账户 + 市场）；提交所有权还要求
   * 同一会话代次，让在飞提交 / status 不跨代沿用（A→B→A 不复活旧意图）。会话瞬时复核只换代次、
   * 不换账户，草稿必须留着。`isForeign` 同时决定首次发布的投影（`read`）与接管时是否重置编辑器。
   */
  private sharesSubmitOwnership(input: OrderTicketRuntimeInput<T>): boolean {
    return this.ownsSameDraft(input) && this.input.identityGeneration === input.identityGeneration;
  }

  private ownsSameDraft(input: OrderTicketRuntimeInput<T>): boolean {
    return this.input.identity === input.identity;
  }

  private isForeign(): boolean {
    const active = this.spec.slot.active;
    return active !== undefined && !active.ownsSameDraft(this.input);
  }

  activate(): () => void {
    this.hasActivated = true;
    // 导航保留的隐藏实例只登记挂载；真正显示时才接管唯一编辑器。但被 sheet 盖住时挂载的实例
    // （如在市场选择 sheet 里换币）数据需求仍在：先把输入订阅挂上，接管时零等待。
    if (!this.demand.display) {
      this.inputDemand.apply(dataOnlyDemand(this.demand));
      return () => this.invalidate();
    }
    const { slot, editor } = this.spec;
    if (slot.active !== this) {
      if (this.isForeign()) editor.resetForIdentity();
      slot.active?.invalidate();
      slot.active = this;
    }
    this.live = true;
    this.inputDemand.apply(this.demand);
    this.publish();
    this.stopListeners?.();
    const publishEdit = () => {
      if (this.live && this.demand.display) this.display.publish(this.snapshot(), true);
    };
    const off = editor.subscribe(publishEdit);
    const offStatus = this.status.subscribe(publishEdit);
    this.stopListeners = () => {
      off();
      offStatus();
    };
    return () => this.invalidate();
  }

  private invalidate(): void {
    this.live = false;
    this.revision += 1;
    this.stopListeners?.();
    this.stopListeners = undefined;
    this.inputDemand.stop();
    this.display.cancelPending();
    if (!this.status.getState().executing && this.owner) this.release(this.owner);
  }

  /**
   * 展示需求与数据需求分开生效（ADR-0115 修订 / ADR-0130）：sheet 遮挡只停展示发布，输入订阅
   * 与已收到的数据保留；失焦 / 后台（`data: false`）才释放。编辑器所有权仍只在真正显示时接管。
   */
  setDemand(demand: MarketDataDemand): void {
    const resumed = demand.display && !this.demand.display;
    this.demand = demand;
    if (demand.display && !this.live && this.hasActivated) {
      this.activate();
      return;
    }
    if (!this.live) {
      if (this.hasActivated) this.inputDemand.apply(dataOnlyDemand(demand));
      return;
    }
    this.inputDemand.apply(demand);
    if (!demand.display) this.display.cancelPending();
    else if (resumed) this.publish();
  }

  private snapshot = (): OrderTicketSnapshot<T> => {
    const status = this.status.getState();
    const { fields, buy, sell } = this.read();
    const previous = this.displaySnapshot;
    if (
      previous &&
      previous.fields === fields &&
      previous.buy === buy &&
      previous.sell === sell &&
      previous.isPending === status.pending &&
      previous.isSubmitting === status.executing &&
      previous.submissionPhase === status.phase
    )
      return previous;
    this.displaySnapshot = {
      fields,
      buy,
      sell,
      isPending: status.pending,
      isSubmitting: status.executing,
      submissionPhase: status.phase,
    };
    return this.displaySnapshot;
  };

  private synchronize(): T["received"] {
    const received = this.input.read();
    this.spec.editor.synchronize(received);
    return received;
  }

  /** 裁决依赖之外的值变了（如异步到达的展示费率）：丢掉缓存，下一次读重算。 */
  protected invalidateResolution(): void {
    this.cached = undefined;
  }

  read = (): OrderTicketResolution<T> => {
    const received = this.input.read();
    // 首次发布只投影本身份草稿；构造过程不写全局状态。
    const { draft, attempted } = this.spec.editor.project(received, this.isForeign());
    const key = this.resolver.key?.(draft);
    const cached = this.cached;
    if (
      cached?.received === received &&
      cached.draft === draft &&
      cached.attempted === attempted &&
      Object.is(cached.key, key)
    )
      return cached.result;
    const result = reuseTicketResult(
      this.previousResult,
      this.resolver.resolve(received, draft, attempted),
    );
    this.previousResult = result;
    this.cached = { received, draft, attempted, key, result };
    return result;
  };

  private transition(intent: T["intent"] | OrderTicketRuntimeIntent): T["dispatchOutcome"] {
    const { editor } = this.spec;
    if (!this.live || this.input.isIdentityCurrent?.() === false) return editor.unchanged;
    const received = this.synchronize();
    const before = editor.readDraft();
    const outcome = editor.dispatch(intent, received);
    // 活跃展示由 store 订阅同步发布；隐藏 = 真看不见（ADR-0148），恢复时 publish 读最新。
    if (editor.readDraft() !== before) this.revision += 1;
    return outcome;
  }

  dispatch = (intent: T["intent"]): T["dispatchOutcome"] => this.transition(intent);

  refresh = (): void => {
    if (this.live && this.demand.display) {
      this.synchronize();
      this.display.publish(this.snapshot());
    }
  };

  /** 延用原展示源的通知节奏；命令与草稿编辑不等待此发布。 */
  publish = (): void => {
    if (!this.live) return;
    this.refresh();
  };

  private execute = async (side: OrderTicketSide): Promise<OrderTicketSubmitOutcomeOf<T>> => {
    const current = this.read();
    const verdict = side === "buy" ? current.buy : current.sell;
    if (!verdict.canSubmit) {
      this.spec.editor.markAttempted(side);
      return (
        this.spec.blockedOutcome?.(verdict.reason.code) ?? {
          status: "blocked",
          reason: verdict.reason.code,
        }
      );
    }
    if (this.input.isCurrent?.() === false) throw new Error("Trading signer not ready");
    return this.executeVars(side, verdict.vars);
  };

  private executeVars = async (side: OrderTicketSide, vars: T["vars"]): Promise<T["outcome"]> => {
    const { editor } = this.spec;
    const draft = editor.readDraft();
    this.status.setState({ executing: true, phase: "confirming" });
    const outcome = await this.input.execute(vars, (phase) => this.status.setState({ phase }));
    this.settleSubmission(side, draft, outcome);
    return outcome;
  };

  /**
   * 受理收尾：直接提交与各 context 对未知单的重查共用这一步，不各抄一份。受理即清该侧尝试位；
   * 实例仍活、身份仍当前、草稿自 `startDraft` 起未被改动，才清空输入（`clearAfterSubmit`）。
   */
  protected settleSubmission(
    side: OrderTicketSide,
    startDraft: T["draft"],
    outcome: T["outcome"],
  ): void {
    const { editor } = this.spec;
    if (!this.spec.isAccepted(outcome)) return;
    editor.clearAttempt(side);
    if (
      this.spec.clearDraftOnAccept &&
      this.live &&
      this.input.isIdentityCurrent?.() !== false &&
      editor.readDraft() === startDraft
    )
      this.transition({ type: "clearAfterSubmit" });
  }

  submit = async (side: OrderTicketSide): Promise<OrderTicketSubmitOutcomeOf<T>> => {
    // 兼容旧 controller 的写口仍委托同一执行所有者。
    if (!this.live || this.input.isIdentityCurrent?.() === false || this.status.getState().pending)
      throw new Error("Order runtime is unavailable");
    const owner = this.acquire();
    if (!owner) throw new Error("Order runtime is unavailable");
    try {
      return await this.execute(side);
    } finally {
      this.release(owner);
    }
  };

  private acquire(): object | undefined {
    if (!this.live || this.status.getState().pending) return undefined;
    const owner = {};
    this.owner = owner;
    this.releaseInputs = this.input.retainInputs?.();
    this.status.setState({ owner, pending: true, phase: null });
    return owner;
  }

  private release(owner: object): void {
    if (this.owner === owner) {
      this.releaseInputs?.();
      this.releaseInputs = undefined;
      this.owner = undefined;
    }
    if (this.status.getState().owner === owner) this.status.setState(IDLE_STATUS);
  }

  /**
   * 一侧的成品下单写动作（ADR-0108）：门由调用方注入，写动作工厂由 context 传入（account 的
   * `createTradingWriteAction`）。runtime 提供裁决、确认载荷冻结、同步所有权与草稿版本校验。
   */
  protected composePlaceOrderAction<GateKind, Action extends OrderTicketWriteActionLike>(
    options: OrderTicketPlaceOrderOptions<T>,
    gate: OrderTicketWriteGate<GateKind>,
    publication: OrderTicketPublication<T> | undefined,
    createWriteAction: (
      input: OrderTicketWriteActionInput<
        GateKind,
        WithOrderTicketAttempt<T["outcome"], T["payload"]>,
        OrderTicketAttemptOf<T>
      >,
    ) => Action,
  ): Action {
    type Result = WithOrderTicketAttempt<T["outcome"], T["payload"]>;
    type Verdict = OrderTicketWriteVerdict<Result, OrderTicketAttemptOf<T>>;
    const runtime = this;
    const { spec } = this;
    const { side } = options;
    let owner: object | undefined;
    // 写口没有执行者 = 压过门 UI 恒禁用；其余不可提交（含行情未到的 `unavailable` 按钮）只映射成
    // 「不可尝试」：门没开的入口仍应可点开授权说明窗。
    const blocked = (
      reason: Issue<T["code"], T["field"]>,
      button: OrderTicketVerdictOf<T>["button"],
      attempt: OrderTicketAttemptOf<T>,
    ): Verdict =>
      spec.isUnavailable?.(reason)
        ? { canRun: false, reason: attempt, unavailable: true }
        : { canRun: false, reason: attempt, attemptable: button === "attemptable" };
    // 展示面的原因跟随已发布裁决；聚焦字段取同一草稿的实时尝试结果（展示可能晚于接收一拍）。
    const presentedAttempt = (reason: Issue<T["code"], T["field"]>): OrderTicketAttemptOf<T> =>
      runtime.read().attempts[side] ?? { issue: reason, focus: reason.field };
    // 本次尝试冻结的确认载荷：prepare 时定稿，确认框与执行结果共用同一份（确认期间行情变化不改写它）。
    let frozen: T["payload"] | undefined;
    const payloadOf = (resolution: OrderTicketResolution<T>): T["payload"] | undefined => {
      const verdict = side === "buy" ? resolution.buy : resolution.sell;
      if (!verdict.canSubmit) return undefined;
      return spec.confirmPayload({ side, resolution, verdict });
    };
    const liveVerdict = (): Verdict => {
      const current = runtime.read();
      const verdict = side === "buy" ? current.buy : current.sell;
      if (!verdict.canSubmit) {
        const attempt = current.attempts[side];
        if (attempt === null) throw new Error("Non-submittable verdict must carry an attempt");
        return blocked(verdict.reason, verdict.button, attempt);
      }
      return {
        canRun: true,
        run: () => {
          // 冻结载荷只属于本次尝试：取用即清，下一次 run 必经 prepare 重新冻结。
          const attempt = frozen ?? payloadOf(current);
          frozen = undefined;
          if (attempt === undefined) throw new Error("Order verdict is not submittable");
          const { vars } = verdict;
          // 内核自己跑完并分类，结果即回执（ADR-0187）。
          return runtime
            .executeVars(side, vars)
            .then((outcome): Result => ({ ...outcome, attempt }));
        },
      };
    };
    const action = createWriteAction({
      get gateKind() {
        return gate.gateKind;
      },
      guard: () =>
        runtime.live &&
        runtime.input.isIdentityCurrent?.() !== false &&
        gate.guard() &&
        runtime.input.isCurrent?.() !== false,
      get isPending() {
        return runtime.status.getState().pending;
      },
      captureReadiness: gate.captureReadiness,
      pending: {
        acquire: () => {
          owner = runtime.acquire();
          return owner !== undefined;
        },
        release: () => {
          if (owner) runtime.release(owner);
        },
      },
      ...(publication
        ? {
            presentation: {
              isPending: publication.isPending,
              verdict:
                publication.reason === null
                  ? {
                      canRun: true as const,
                      // 执行恒读实时裁决；展示面只决定按钮态。
                      run: () => {
                        const live = liveVerdict();
                        if (!live.canRun) throw new Error("Order verdict is not submittable");
                        return live.run();
                      },
                    }
                  : blocked(
                      publication.reason,
                      publication.button,
                      presentedAttempt(publication.reason),
                    ),
            },
          }
        : {}),
      get verdict() {
        return liveVerdict();
      },
      prepare: () => {
        runtime.transition({ type: "chooseSide", side });
        const revision = runtime.revision;
        const draft = spec.editor.readDraft();
        const pending = payloadOf(runtime.read());
        frozen = pending;
        let requested = false;
        return {
          isCurrent: () =>
            runtime.live && runtime.revision === revision && spec.editor.readDraft() === draft,
          confirm: () => {
            if (!options.confirmBeforeOrder) return Promise.resolve(true);
            if (!pending) return Promise.resolve(false);
            requested = true;
            return options.requestConfirmation(pending);
          },
          confirmationRequested: () => requested,
        };
      },
    });
    return {
      ...action,
      // 对不可提交草稿的点击即一次提交尝试：置该侧尝试位，空必填类问题随之亮出（Addendum B2）。
      run: async () => {
        const outcome = await action.run();
        const reason = outcome.ran ? undefined : outcome.reason;
        // 确认后被裁决拦下（superseded.cause）同样是一次提交尝试：逐格原因要亮出来。
        if (reason?.kind === "action" || reason?.cause?.kind === "action") {
          spec.editor.markAttempted(side);
        }
        return outcome;
      },
    };
  }
}
