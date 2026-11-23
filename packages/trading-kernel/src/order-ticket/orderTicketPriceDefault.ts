// 限价类 Order Ticket 的「Price 自动预填 mid」来源追踪——与市场无关的那一半（SIGLA-219 / SIGLA-1105）。
// perps / spot 各自只提供：市场身份键、哪些订单类型吃默认价、切市场重置、mid → 合法 tick 的量化。
// 规则：同一市场只消费第一个可用 mid；用户手填 / 清空后自动值不再覆盖；切市场时自动值跟到新市场；
// 离开限价类订单时仍是自动值则清掉。

export type OrderTicketPriceSource =
  | {
      readonly kind: "automatic";
      readonly marketCoin: string;
      /** 已落进草稿的自动价；null = 已进入该市场、等首个 mid。 */
      readonly value: string | null;
    }
  | { readonly kind: "user" }
  | null;

export interface OrderTicketPriceDefaultState<D extends { readonly price: string }> {
  readonly draft: D;
  /** 草稿当前绑定的市场身份键；null = 尚未绑定。 */
  readonly marketCoin: string | null;
  readonly priceSource: OrderTicketPriceSource;
}

export interface OrderTicketPriceDefaultPolicy<D extends { readonly price: string }> {
  /** 当前订单类型是否吃 mid 默认价（perps：Limit / Stop Limit / Take Limit；spot：Limit）。 */
  readonly wantsDefaultPrice: (draft: D) => boolean;
  /** 切市场的草稿重置（SIGLA-491）。 */
  readonly resetForMarket: (draft: D) => D;
}

export interface OrderTicketPriceDefaultInput<D extends { readonly price: string }> {
  readonly marketCoin: string;
  readonly mid?: string;
  /**
   * mid → 草稿价。输入回填与写路径**必须同值**，故实现方须走「协议量化」那一个门
   * （`roundToValidTick(mid, side)`，ADR-0134 决策 1）：回填值已是合法 tick ⇒ 提交时再规整是恒等变换。
   */
  readonly quantize: (mid: string, draft: D) => string;
}

type State<D extends { readonly price: string }> = OrderTicketPriceDefaultState<D>;

function automaticPriceIsCurrent<D extends { readonly price: string }>(state: State<D>): boolean {
  return (
    state.priceSource?.kind === "automatic" &&
    state.priceSource.value !== null &&
    state.draft.price === state.priceSource.value
  );
}

function withAutomaticPrice<D extends { readonly price: string }>(
  state: State<D>,
  input: OrderTicketPriceDefaultInput<D>,
  mid: string,
): State<D> {
  const price = input.quantize(mid, state.draft);
  return {
    draft: { ...state.draft, price },
    marketCoin: state.marketCoin,
    priceSource: { kind: "automatic", marketCoin: input.marketCoin, value: price },
  };
}

function withoutAutomaticPrice<D extends { readonly price: string }>(state: State<D>): State<D> {
  return { ...state, draft: { ...state.draft, price: "" }, priceSource: null };
}

function enterMarket<D extends { readonly price: string }>(
  policy: OrderTicketPriceDefaultPolicy<D>,
  state: State<D>,
  input: OrderTicketPriceDefaultInput<D>,
): State<D> {
  const draft = policy.resetForMarket(state.draft);
  if (!policy.wantsDefaultPrice(draft)) {
    return { draft, marketCoin: input.marketCoin, priceSource: null };
  }

  const entered: State<D> = {
    draft,
    marketCoin: input.marketCoin,
    priceSource: { kind: "automatic", marketCoin: input.marketCoin, value: null },
  };
  return input.mid === undefined ? entered : withAutomaticPrice(entered, input, input.mid);
}

/** 将行情输入归约到 Order Ticket 草稿；同市场只消费第一个可用 mid，无变化返回原 state 引用。 */
export function synchronizeOrderTicketPriceDefault<D extends { readonly price: string }>(
  policy: OrderTicketPriceDefaultPolicy<D>,
  state: State<D>,
  input: OrderTicketPriceDefaultInput<D>,
): State<D> {
  const { marketCoin, mid } = input;
  if (state.marketCoin !== marketCoin) return enterMarket(policy, state, input);

  const needsPrice = policy.wantsDefaultPrice(state.draft);
  const automaticSource = state.priceSource?.kind === "automatic" ? state.priceSource : null;

  if (automaticSource?.marketCoin === marketCoin) {
    // 离开限价类（含偏好恢复带来的切换，reducer 不清价）：仍是自动值则清掉。
    if (!needsPrice) return automaticPriceIsCurrent(state) ? withoutAutomaticPrice(state) : state;
    if (automaticSource.value !== null || mid === undefined) return state;
    return withAutomaticPrice(state, input, mid);
  }

  const canApplyDefault =
    state.priceSource?.kind !== "user" &&
    (state.draft.price === "" || automaticPriceIsCurrent(state));
  if (!canApplyDefault) {
    return state.priceSource?.kind === "user" ? state : { ...state, priceSource: { kind: "user" } };
  }

  if (!needsPrice) return automaticPriceIsCurrent(state) ? withoutAutomaticPrice(state) : state;

  if (mid !== undefined) return withAutomaticPrice(state, input, mid);
  return {
    ...state,
    draft: state.draft.price === "" ? state.draft : { ...state.draft, price: "" },
    priceSource: { kind: "automatic", marketCoin, value: null },
  };
}

/** 改订单类型的 kernel intent（`OrderTicketIntent`）：价被它清空不算用户清空。 */
const ORDER_TYPE_INTENTS: ReadonlySet<string> = new Set(["switchOrderType", "restorePreferences"]);

/**
 * 用户 intent 与「切入限价类时 reducer 自动回填 mid」共用同一来源追踪，防止后续行情覆盖用户值。
 * intent 名均为 kernel `OrderTicketIntent` 自有的基础 intent，不认识 context 扩展 intent。
 * `automaticMarketCoin`：本次 intent 有行情上下文时的市场身份键（无上下文传 null）。
 */
export function priceSourceAfterOrderTicketIntent<D extends { readonly price: string }>(input: {
  readonly current: State<D>;
  readonly nextDraft: D;
  readonly intent: { readonly type: string };
  readonly automaticMarketCoin: string | null;
}): OrderTicketPriceSource {
  const { current, nextDraft, intent, automaticMarketCoin } = input;
  if (intent.type === "enterPrice") return { kind: "user" };
  if (nextDraft.price === current.draft.price) return current.priceSource;
  if (ORDER_TYPE_INTENTS.has(intent.type)) {
    // 切单型清空了价 ⇒ 回到「无来源」：再进限价类时由行情同步按首个 mid 预填。
    if (nextDraft.price === "") return null;
    if (intent.type === "switchOrderType" && automaticMarketCoin !== null) {
      return { kind: "automatic", marketCoin: automaticMarketCoin, value: nextDraft.price };
    }
  }
  return { kind: "user" };
}
