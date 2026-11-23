import type BigNumber from "bignumber.js";

export type OrderTicketSide = "buy" | "sell";

export interface OrderTicketDraft<OrderType, SizeBasis extends PropertyKey, TimeInForce> {
  readonly side: OrderTicketSide;
  readonly orderType: OrderType;
  readonly orderBasis: SizeBasis;
  readonly sizeInputs: Readonly<Record<SizeBasis, string>>;
  readonly price: string;
  readonly timeInForce: TimeInForce;
}

export type OrderTicketIntent<
  OrderType,
  SizeBasis extends PropertyKey,
  TimeInForce,
  BookLevel,
  Preferences,
> =
  | { readonly type: "chooseSide"; readonly side: OrderTicketSide }
  | { readonly type: "switchOrderType"; readonly orderType: OrderType }
  | { readonly type: "enterPrice"; readonly value: string }
  | { readonly type: "enterSize"; readonly value: string }
  | { readonly type: "switchSizeBasis"; readonly basis: SizeBasis }
  | { readonly type: "applySizeRatio"; readonly ratio: number }
  | { readonly type: "takeBookLevel"; readonly level: BookLevel }
  | { readonly type: "setTimeInForce"; readonly timeInForce: TimeInForce }
  | { readonly type: "restorePreferences"; readonly preferences: Preferences }
  | { readonly type: "clearAfterSubmit" };

export interface ResolvedOrderSizeInput<SizeBasis extends PropertyKey> {
  readonly basis: SizeBasis;
  readonly value: string;
}

export interface ResolvedBookLevel<SizeBasis extends PropertyKey> {
  readonly price: string;
  readonly size?: ResolvedOrderSizeInput<SizeBasis>;
}

export interface OrderTicketResetInvariant<State, Intent> {
  readonly shouldReset: (current: State, intent: Intent, next: State) => boolean;
  readonly reset: (state: State) => State;
}

export interface OrderTicketBooleanFlag<State> {
  readonly isEnabled: (state: State) => boolean;
  readonly setEnabled: (state: State, enabled: boolean) => State;
}

export interface OrderTicketExclusiveInvariant<State> {
  readonly left: OrderTicketBooleanFlag<State>;
  readonly right: OrderTicketBooleanFlag<State>;
  /** 两侧在同一 transition 同时开启时的确定性胜者。 */
  readonly tieWinner: "left" | "right";
}

export interface OrderTicketReducerConfig<
  State extends OrderTicketDraft<OrderType, SizeBasis, TimeInForce>,
  OrderType,
  SizeBasis extends PropertyKey,
  TimeInForce,
  BookLevel,
  Preferences,
  ExtensionIntent,
> {
  readonly sizeBases: ReadonlyArray<SizeBasis>;
  readonly resolveSizeBasisInput: (state: State, basis: SizeBasis) => string | null;
  readonly resolveSizeRatio: (
    state: State,
    ratio: number,
  ) => ResolvedOrderSizeInput<SizeBasis> | null;
  readonly resolveBookLevel: (
    state: State,
    level: BookLevel,
  ) => ResolvedBookLevel<SizeBasis> | null;
  /** 切到目标订单类型时应恢复的 TIF；允许市场为不同档位维护独立偏好。 */
  readonly resolveTimeInForceForOrderType: (state: State, orderType: OrderType) => TimeInForce;
  readonly limitOrderTypeFor: (orderType: OrderType) => OrderType;
  readonly restorePreferences: (state: State, preferences: Preferences) => State;
  /** 偏好要求的数量口径；null = 不动（如草稿在不进偏好的 `margin` 档）。 */
  readonly restoreSizeBasis?: (state: State, preferences: Preferences) => SizeBasis | null;
  readonly clearAfterSubmit: (state: State) => State;
  readonly isExtensionIntent: (
    intent: AnyOrderTicketIntent<
      OrderType,
      SizeBasis,
      TimeInForce,
      BookLevel,
      Preferences,
      ExtensionIntent
    >,
  ) => intent is ExtensionIntent;
  readonly reduceExtension: (state: State, intent: ExtensionIntent) => State;
  readonly resetInvariants?: ReadonlyArray<
    OrderTicketResetInvariant<
      State,
      AnyOrderTicketIntent<
        OrderType,
        SizeBasis,
        TimeInForce,
        BookLevel,
        Preferences,
        ExtensionIntent
      >
    >
  >;
  readonly exclusiveInvariants?: ReadonlyArray<OrderTicketExclusiveInvariant<State>>;
}

export type AnyOrderTicketIntent<
  OrderType,
  SizeBasis extends PropertyKey,
  TimeInForce,
  BookLevel,
  Preferences,
  ExtensionIntent,
> = OrderTicketIntent<OrderType, SizeBasis, TimeInForce, BookLevel, Preferences> | ExtensionIntent;

/** 一条已定位的问题（ADR-0107 Addendum B1）；壳只把 `code` 译成文案。 */
export interface Issue<Code, Field> {
  readonly code: Code;
  readonly field: Field | "form";
  /** 可直达的补救入口（如 perps 超仓位上限 → 调杠杆）；壳不按 code 推断。 */
  readonly remedy?: string;
  readonly params?: Readonly<Record<string, string>>;
}

/**
 * 按钮态：`unavailable` 只给点了也不会有任何有意义反馈的问题（tab 不支持 / 行情未就绪）；
 * 其余一律 `attemptable`——点击即聚焦 + 亮主原因（Addendum B3）。
 */
export type SideVerdictButton = "ready" | "attemptable" | "unavailable";

/** context 私有元数据表的一行：每个问题 code 落哪个字段、是否等尝试后再亮、是否让按钮不可用。 */
export interface IssueRule<Field> {
  readonly field: Field | "form";
  /** 空必填类：提交尝试前不进 `feedback`。 */
  readonly revealOnAttempt: boolean;
  readonly disposition: Exclude<SideVerdictButton, "ready">;
  readonly remedy?: string;
}

/** 对不可提交草稿的一次提交尝试：该聚焦哪格、亮哪条原因（Addendum B2）。 */
export interface SubmitAttempt<Code, Field> {
  readonly issue: Issue<Code, Field>;
  /** 视觉顺序第一个空必填字段，否则主原因所在字段。 */
  readonly focus: Field | "form";
}

/**
 * footer 每格的发布值状态（ADR-0107 Addendum B4）：`notApplicable` = 这一格对当前草稿不存在
 * （如净仓归零的强平价、reduce-only 的保证金）；`unknown` = 本该有值但现在给不出（未连接 / 不可预览 /
 * 行情未到）。规则归各市场内核，壳只按 `kind` 分支做格式化。
 */
export type FooterCell<T> =
  | { readonly kind: "value"; readonly value: T }
  | { readonly kind: "notApplicable" }
  | { readonly kind: "unknown" };

interface SideVerdictBase<Code, Field, Footer, Confirmation> {
  /** 经「提交尝试」门控后的逐字段反馈（Field Feedback）。 */
  readonly feedback: ReadonlyMap<Field, Issue<Code, Field>>;
  /** 表单级（非字段）反馈，同样经尝试门控。 */
  readonly formFeedback: ReadonlyArray<Issue<Code, Field>>;
  readonly footer: Footer;
  readonly confirmation: Confirmation | null;
  readonly maxSize: BigNumber;
}

/** 逐侧呈现裁决（ADR-0107 Addendum B1）：发布呈现态，不发布 blocker 集合。 */
export type SideVerdict<Code, Field, Footer, Confirmation, Vars> = SideVerdictBase<
  Code,
  Field,
  Footer,
  Confirmation
> &
  (
    | {
        readonly canSubmit: true;
        readonly button: "ready";
        readonly reason: null;
        readonly vars: Vars;
      }
    | {
        readonly canSubmit: false;
        readonly button: Exclude<SideVerdictButton, "ready">;
        /** 不可提交时的主原因（按钮文案 / toast），优先级 context 私有。 */
        readonly reason: Issue<Code, Field>;
      }
  );

export interface OrderTicket<Fields, Verdict, Intent, SubmitOutcome> {
  readonly fields: Fields;
  readonly buy: Verdict;
  readonly sell: Verdict;
  readonly dispatch: (intent: Intent) => void;
  readonly submit: (side: OrderTicketSide) => Promise<SubmitOutcome>;
}
