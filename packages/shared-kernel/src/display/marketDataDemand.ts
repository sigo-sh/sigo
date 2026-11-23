/**
 * 展示需求与数据需求是两回事，壳必须分开表达。
 *
 * ADR-0115 原文要求「页面 blur、sheet 遮挡、App inactive/background 分别处理」。
 * 压成一个布尔的后果很具体：开一个 sheet 就会撤订阅，白白 unsub/resub 一轮，
 * 还把手上的快照打成 stale——而 sheet 只是盖住了屏幕，数据需求一点没变。
 */
export interface MarketDataDemand {
  /** 要不要把更新发布到屏幕。被遮挡/失焦时置 false 即可省掉渲染。 */
  readonly display: boolean;
  /** 要不要保持订阅。只有真正不再需要这份行情时才置 false。 */
  readonly data: boolean;
}

/** 默认：两样都要。给不关心生命周期的消费方（一次性面板、测试）用。 */
export const ACTIVE_MARKET_DATA_DEMAND: MarketDataDemand = { display: true, data: true };

/**
 * 两样都不要：屏还挂着，但用户看不见它（ADR-0130 的失焦态）。
 *
 * 身份恒定是它的用处所在——`useEffect` 依赖数组按身份比，
 * 失焦期间不会因为每 render 新建对象而反复接线。
 */
export const IDLE_MARKET_DATA_DEMAND: MarketDataDemand = { display: false, data: false };

/**
 * 要数据不要渲染：被 sheet / 弹窗盖住的屏，以及只为「保住订阅」而调读 hook 的命令面
 * （下单票据把值从接收层直接读走，不经 render）。
 */
export const DATA_ONLY_MARKET_DATA_DEMAND: MarketDataDemand = { display: false, data: true };

/**
 * 去掉展示、保留数据需求：只为「保住订阅」的消费方（下单票据读接收层、未显示时的输入租约）用。
 * 返回模块级常量，身份稳定，可直接进依赖数组。
 */
export function dataOnlyDemand(demand: MarketDataDemand): MarketDataDemand {
  return demand.data ? DATA_ONLY_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND;
}

/**
 * demand → React Query 观察者的两个旋钮（展开进 `useQuery` 的 options）。
 *
 * - `enabled: false` 停掉轮询与重取，但 observer **仍挂在 cache 上** ⇒ 常驻屏失焦期间数据
 *   不进 gc 倒计时，切回先显示上一份、`staleTime: 0` 立刻重取后静默替换（ADR-0149）。
 *   不用 `subscribed: false`：那会让 query 零观察者，`gcTime` 一到数据被收，切回只剩骨架。
 * - `notifyOnChangeProps: []` 让推送照落 cache，但不触发本组件重渲。
 *
 * 调用方自己的启用前提（有地址 / 有 coin；无前提传 `true`）经 `precondition` 取「与」。
 * 必填而非可选：可选就会有人漏传、再在展开之后单写 `enabled`——那会盖掉数据需求，
 * 失焦屏照样在后台取数（同 ADR-0130 决策 2「不留可选参数」）。
 *
 * 两根轴分开的意义在「sheet 盖住」这一档：数据要继续收，渲染可以停。
 * kernel 不引 React Query——返回的是结构化字面量，由调用方展开。
 */
export function demandQueryGates(
  demand: MarketDataDemand,
  precondition: boolean,
): {
  readonly enabled: boolean;
  readonly notifyOnChangeProps: never[] | undefined;
} {
  return {
    enabled: precondition && demand.data,
    notifyOnChangeProps: demand.display ? undefined : [],
  };
}
