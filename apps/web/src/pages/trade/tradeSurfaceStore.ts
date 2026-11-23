/**
 * 交易页壳局部 store：kind 绑定件 → 共享 chart host 的单向发布通道（ADR-0026 修订 + ADR-0085 D7）。
 *
 * 为什么要这么一层：TradingView 跑在 iframe 里，**iframe 一旦 reparent 就会重载**，所以
 * 图表容器的 React 树位置必须恒定——它只能挂在跨 kind/mode 不换的响应式布局 chart 槽里。
 * 于是 perp / spot / outcome 各自的 hooks 只能住在**条件渲染的绑定件**（自身 render null）里，
 * 把当前符号与叠加层数据发到这里，由 host 读出来喂给常驻 widget。
 *
 * 两个字段的生命周期**刻意不同**：
 * - `spec` 粘性：绑定件卸载时**不清**。切 kind 的那一两帧里图表继续显示上一个符号，
 *   等新绑定件发布后走 in-place `setSymbol`——清了就等于自己制造一次白屏。
 * - `status` 易失：绑定件卸载即清。它决定响应式布局的**其余槽位**能不能渲染，
 *   残留会让新 kind 的槽位拿着旧 kind 的「已就绪」误开门。
 */
import { useEffect, useLayoutEffect } from "react";
import { create } from "zustand";

import type { MarketKind } from "@sigla/shared-kernel";
import {
  DEFAULT_CHART_CHROME,
  type ChartChromeState,
  type TradingViewKlineWidgetProps,
} from "@sigla/widgets/tradingview";

/** 绑定件就绪度：决定除 chart 外的槽位是否渲染，以及页面是否盖 guard 遮罩。 */
export type TradeSurfaceStatus = "loading" | "ready" | "empty";

/**
 * 当前符号 + 叠加层数据；host 原样 spread 给常驻 TradingView widget。
 *
 * 直接从 widget 的 props 挖子集，不另抄一份字段表——抄一份的话每加一个图表 prop 就要改
 * widget / 本类型 / host 转发三处，且两边漂移了类型也不报错。壳自己决定的输入
 * （theme / lang / 配色 / loading / 全屏根）不在其中，由 host 就地读。
 */
export type TradeChartSpec = Pick<
  TradingViewKlineWidgetProps,
  | "ticker"
  | "symbolResolver"
  | "positionLine"
  | "orderLines"
  | "onOrderLineMove"
  | "onOrderLineCancel"
  | "onRequestTradeMarkers"
  | "tradeMarkersVersion"
  | "quickOrderPlusEnabled"
  | "quickOrderSettingsTitle"
  | "onQuickOrderPoint"
  | "onQuickOrderSettingsOpen"
  | "horizontalLineRequest"
  | "onHorizontalLineRequestHandled"
>;

interface TradeSurfaceStore {
  /** 最后一次发布的符号（粘性，跨绑定件卸载存活）。 */
  spec: TradeChartSpec | null;
  /** 当前挂载中的绑定件就绪度（易失，卸载即清）。 */
  status: {
    readonly kind: MarketKind;
    readonly status: TradeSurfaceStatus;
    readonly canShowChart: boolean;
  } | null;
  /** host 的图表根节点：perp 的 Quick Order 浮层 / TP-SL 弹窗 portal 到这里。 */
  chartRoot: HTMLElement | null;
  chartChrome: ChartChromeState;
}

const useTradeSurfaceStore = create<TradeSurfaceStore>()(() => ({
  spec: null,
  status: null,
  chartRoot: null,
  chartChrome: DEFAULT_CHART_CHROME,
}));

const selectSpec = (s: TradeSurfaceStore) => s.spec;
const selectChartRoot = (s: TradeSurfaceStore) => s.chartRoot;

export const useTradeChartSpec = () => useTradeSurfaceStore(selectSpec);
export const useTradeChartChrome = () => useTradeSurfaceStore((s) => s.chartChrome);
export const publishTradeChartChrome = (chartChrome: ChartChromeState): void => {
  useTradeSurfaceStore.setState({ chartChrome });
};

export const useTradeChartRoot = () => useTradeSurfaceStore(selectChartRoot);

/** 本 kind 的槽位能不能渲染：认 kind 才算数——旧 kind 的 ready 不给新 kind 开门。 */
export const useTradeSurfaceStatus = (kind: MarketKind): TradeSurfaceStatus =>
  useTradeSurfaceStore((s) => (s.status?.kind === kind ? s.status.status : "loading"));

/** 可见性与当前绑定件同生灭：旧 kind 的下架判据不能关掉新 kind 的图表。 */
export const useCanShowTradeChart = (kind: MarketKind): boolean =>
  useTradeSurfaceStore((s) => (s.status?.kind === kind ? s.status.canShowChart : true));

/** host 挂载/卸载时登记图表根节点。 */
export function usePublishTradeChartRoot(chartRoot: HTMLElement | null): void {
  useEffect(() => {
    useTradeSurfaceStore.setState({ chartRoot });
    return () => {
      useTradeSurfaceStore.setState((s) => (s.chartRoot === chartRoot ? { chartRoot: null } : s));
    };
  }, [chartRoot]);
}

/**
 * ⚠️ 发布必须**赶在 paint 前**：切 kind 那一个 commit 里 store 还挂着旧 kind 的就绪度，
 * `useTradeSurfaceStatus(新 kind)` 读出来是 `loading` ⇒ 用 `useEffect`（paint 后才跑）
 * 会实打实闪一帧「整页 loading 遮罩」——本票要消灭的正是这种闪。layout effect 里 setState
 * 走同步重渲，用户看不到那一帧。预渲染（ADR-0064）无 layout effect，退回 useEffect。
 */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * kind 绑定件的发布口：`spec` 为 null 表示「本 kind 当前没有可画的符号」——此时**保留**
 * 上一次发布的 spec（见文件头注释），只更新就绪度。
 */
export function usePublishTradeBinding(
  kind: MarketKind,
  status: TradeSurfaceStatus,
  spec: TradeChartSpec | null,
  canShowChart = true,
): void {
  useIsomorphicLayoutEffect(() => {
    useTradeSurfaceStore.setState(
      spec === null
        ? { status: { kind, status, canShowChart } }
        : { status: { kind, status, canShowChart }, spec },
    );
  }, [kind, status, spec, canShowChart]);

  useIsomorphicLayoutEffect(
    () => () => {
      useTradeSurfaceStore.setState((s) => (s.status?.kind === kind ? { status: null } : s));
    },
    [kind],
  );
}
