/**
 * 交易设置统一 store —— trade-page 用户偏好的单一真值（perp/spot/outcome 共享）。
 *
 * 平台存储由壳在 bootstrap 注入，不打 server。每个字段声明默认值 + 所属 tab；`resetTab(tab, network)`
 * 据此把该 tab 名下的字段复位回默认。字段 schema 同时声明默认值、tab 与恢复规则，
 * reset / hydration / 持久化从同一描述派生——这是「双重置可扩展」的接缝。
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";

import type { Network, NumberFormat, TransactionExpiry } from "@sigla/shared-kernel";
import { clampMaxSlippageBps } from "@sigla/trading-kernel";

import { resolveCandleColors, type CandleColors } from "../colors";
import {
  isTradeLayoutGeometryDefault,
  migrateTradeSettings,
  recoverTradeSettingsValues,
  resetTradeSettingsTab,
  selectPersistedTradeSettingsValues,
  TRADE_LAYOUT_GEOMETRY_DEFAULTS,
  TRADE_SETTINGS_DEFAULTS,
  TRADE_SETTINGS_PERSIST_VERSION,
  type ColorPreference,
  type CompactTradeTab,
  type LayoutSide,
  type MarketPanelLayout,
  type MarketPanelTab,
  type OrderEntryMode,
  type OrderPanelPreferences,
  type OrderPanelPreferencesListener,
  type OrderSizeUnit,
  type PositionSizeUnit,
  type QuickOrderFloatingPosition,
  type QuickOrderPreferences,
  type SettingsTab,
  type TradeSettingsValues,
  type UpTone,
} from "./tradeSettingsSchema";

export type {
  ColorPreference,
  UpTone,
  LayoutSide,
  MarketPanelLayout,
  MarketPanelTab,
  CompactTradeTab,
  OrderEntryMode,
  OrderPanelPreferences,
  OrderPanelPreferencesListener,
  OrderSizeUnit,
  OrderTifPreference,
  OrderTypePreference,
  PositionSizeUnit,
  QuickOrderFloatingPosition,
  QuickOrderPreferences,
  SettingsTab,
  TpslAmountUnit,
} from "./tradeSettingsSchema";

interface TradeSettingsStore extends TradeSettingsValues {
  /** 平台 adapter 完成恢复（成功、空状态或失败均算完成）后为 true。 */
  readonly hydrated: boolean;
  /** 写单个字段（类型受 key 约束）。 */
  readonly set: <K extends keyof TradeSettingsValues>(
    key: K,
    value: TradeSettingsValues[K],
  ) => void;
  readonly setValues: (patch: Partial<TradeSettingsValues>) => void;
  /** 把某 tab 名下的全部字段复位回默认；`network` 给按网络分段存的字段（隐藏 warning）定重置范围。 */
  readonly resetTab: (tab: SettingsTab, network: Network) => void;
}

export interface TradeSettingsStorage {
  readonly getItem: (name: string) => string | null | Promise<string | null>;
  readonly setItem: (name: string, value: string) => void | Promise<void>;
  readonly removeItem: (name: string) => void | Promise<void>;
}

const memoryStorage: TradeSettingsStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

function recoverStorageResult<T>(
  operation: "read" | "write" | "remove",
  result: T | Promise<T>,
  fallback: T,
): T | Promise<T> {
  if (!(result instanceof Promise)) return result;
  return result.catch((error: unknown) => {
    console.error(`[trade-settings] storage ${operation} failed; using memory state:`, error);
    return fallback;
  });
}

function createResilientStorage(storage: TradeSettingsStorage): TradeSettingsStorage {
  return {
    getItem: (name) => {
      try {
        return recoverStorageResult("read", storage.getItem(name), null);
      } catch (error) {
        console.error("[trade-settings] storage read failed; using memory state:", error);
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        return recoverStorageResult("write", storage.setItem(name, value), undefined);
      } catch (error) {
        console.error("[trade-settings] storage write failed; using memory state:", error);
      }
    },
    removeItem: (name) => {
      try {
        return recoverStorageResult("remove", storage.removeItem(name), undefined);
      } catch (error) {
        console.error("[trade-settings] storage remove failed; using memory state:", error);
      }
    },
  };
}

function mergePersistedTradeSettings(
  persistedState: unknown,
  currentState: TradeSettingsStore,
): TradeSettingsStore {
  return {
    ...currentState,
    ...recoverTradeSettingsValues(persistedState),
  };
}

export const tradeSettingsStore = create<TradeSettingsStore>()(
  persist(
    (set) => ({
      ...TRADE_SETTINGS_DEFAULTS,
      hydrated: false,
      set: (key, value) => set({ [key]: value }),
      setValues: (patch) => set(patch),
      resetTab: (tab, network) => set((state) => resetTradeSettingsTab(tab, state, { network })),
    }),
    {
      name: "sigla-trade-settings",
      version: TRADE_SETTINGS_PERSIST_VERSION,
      migrate: migrateTradeSettings,
      storage: createJSONStorage(() => memoryStorage),
      skipHydration: true,
      // 只持久化 schema 值字段，不持久化方法。
      partialize: selectPersistedTradeSettingsValues,
      merge: mergePersistedTradeSettings,
      onRehydrateStorage: () => (state) => {
        tradeSettingsStore.setState({ hydrated: true });
        // 每次恢复都把完整规范化快照写回，脏值不会等到下一次用户操作才被修复。
        state?.setValues({});
      },
    },
  ),
);

/** 壳级 bootstrap：安装该平台唯一 storage adapter，并等待恢复落地。 */
export async function configureTradeSettingsStorage(storage: TradeSettingsStorage): Promise<void> {
  tradeSettingsStore.setState({ hydrated: false });
  tradeSettingsStore.persist.setOptions({
    storage: createJSONStorage(() => createResilientStorage(storage)),
  });
  await tradeSettingsStore.persist.rehydrate();
}

/** 异步 adapter 的启动门；Web 同步 storage 在首帧前即完成。 */
export function useTradeSettingsHydrated(): boolean {
  return tradeSettingsStore((state) => state.hydrated);
}

/** 当前布局左右——供各 surface 读取喂给 `TradeLayout`。 */
export function useLayoutSide(): LayoutSide {
  return tradeSettingsStore((s) => s.layoutSide);
}

/** 交易页四条分隔柄各自记忆的尺寸键。 */
export type TradeLayoutPane =
  "chartPaneHeight" | "orderFormPaneWidth" | "orderFormPaneHeight" | "marketPaneWidth";

export type TradeLayoutPaneSizes = Readonly<Record<TradeLayoutPane, string | null>>;

/** 四条分隔柄的已记忆尺寸（`null` = 未拖过，由布局按视口取默认）。 */
export function useTradeLayoutPaneSizes(): TradeLayoutPaneSizes {
  return tradeSettingsStore(
    useShallow((state) => ({
      chartPaneHeight: state.chartPaneHeight,
      orderFormPaneWidth: state.orderFormPaneWidth,
      orderFormPaneHeight: state.orderFormPaneHeight,
      marketPaneWidth: state.marketPaneWidth,
    })),
  );
}

/** 拖拽松手时落一条分隔柄的尺寸（`741px` / `22.5%`）。 */
export function setTradeLayoutPaneSize(pane: TradeLayoutPane, size: string): void {
  tradeSettingsStore.getState().set(pane, size);
}

/** 布局几何（四条分隔柄 + 下单区左右）是否全在默认态——供 Reset 入口派生 enabled。 */
export function useIsTradeLayoutDefault(): boolean {
  return tradeSettingsStore(isTradeLayoutGeometryDefault);
}

/**
 * 「Reset layout」：四条分隔柄尺寸与下单区左右回默认，已挂载的交易页立即生效（同一 store）。
 * 配色 / 方向 / 行情版式不动——那是显示偏好，不是布局几何（SIGLA-1083）。
 */
export function resetTradeLayout(): void {
  tradeSettingsStore.getState().setValues(TRADE_LAYOUT_GEOMETRY_DEFAULTS);
}

/** 当前桌面行情面板版式。 */
export function useMarketPanelLayout(): MarketPanelLayout {
  return tradeSettingsStore((state) => state.marketPanelLayout);
}

/** 写桌面行情面板版式。 */
export function setMarketPanelLayout(layout: MarketPanelLayout): void {
  tradeSettingsStore.getState().set("marketPanelLayout", layout);
}

/** 当前行情区选中的页签（Order Book / Trades / Chat）。 */
export function useMarketPanelTab(): MarketPanelTab {
  return tradeSettingsStore((state) => state.marketPanelTab);
}

/** 写行情区页签选择（两壳共用一份偏好；Chat 不在场时由调用方决定是否保住这个值）。 */
export function setMarketPanelTab(tab: MarketPanelTab): void {
  tradeSettingsStore.getState().set("marketPanelTab", tab);
}

/** web compact 布局选中的市场页签（SIGLA-2319：持久化，刷新 / 切市场后保住）。 */
export function useCompactTradeTab(): CompactTradeTab {
  return tradeSettingsStore((state) => state.compactTradeTab);
}

/** 写 web compact 布局的页签选择。 */
export function setCompactTradeTab(tab: CompactTradeTab): void {
  tradeSettingsStore.getState().set("compactTradeTab", tab);
}

/** 当前下单入口模式。 */
export function useOrderEntryMode(): OrderEntryMode {
  return tradeSettingsStore((s) => s.orderEntryMode);
}

/** 写下单入口模式（非反应式）——两壳的设置面共用同一写入口。 */
export function setOrderEntryMode(mode: OrderEntryMode): void {
  tradeSettingsStore.getState().set("orderEntryMode", mode);
}

/** 盘口与下单数量框共用的持久化单位。 */
export function useOrderSizeUnit(): OrderSizeUnit {
  return tradeSettingsStore((state) => state.orderSizeUnit);
}

/** 单一写入口；业务换算成功后才由壳调用。 */
export function setOrderSizeUnit(unit: OrderSizeUnit): void {
  tradeSettingsStore.getState().set("orderSizeUnit", unit);
}

/** 持仓卡 Size 格的展示单位（全部持仓卡共用一份）。 */
export function usePositionSizeUnit(): PositionSizeUnit {
  return tradeSettingsStore((state) => state.positionSizeUnit);
}

/** 写持仓卡 Size 格单位；不影响下单区的 `orderSizeUnit`。 */
export function setPositionSizeUnit(unit: PositionSizeUnit): void {
  tradeSettingsStore.getState().set("positionSizeUnit", unit);
}

function selectOrderPanelPreferences(state: TradeSettingsValues): OrderPanelPreferences {
  return {
    orderType: state.orderType,
    tif: state.tif,
    reduceOnly: state.reduceOnly,
    orderSizeUnit: state.orderSizeUnit,
    attachedTpslEnabled: state.attachedTpslEnabled,
    twapAdvancedEnabled: state.twapAdvancedEnabled,
    attachedTpslAmountUnit: state.attachedTpslAmountUnit,
  };
}

/** 非 React 消费方读取下单面板偏好快照（各壳下单偏好 adapter 的读口）。 */
export function orderPanelPreferencesSnapshot(): OrderPanelPreferences {
  return selectOrderPanelPreferences(tradeSettingsStore.getState());
}

/**
 * 原子写入下单面板偏好。只持久化 ticket 已裁决的结果——reduce-only ⇄ TP/SL 互斥等规则归
 * ticket reducer，store 不再规整。
 */
export function setOrderPanelPreferences(patch: Partial<OrderPanelPreferences>): void {
  tradeSettingsStore.getState().setValues(patch);
}

/** 订阅偏好变化；供平台壳把同一份真值投影进各业务草稿。 */
export function subscribeOrderPanelPreferences(
  listener: OrderPanelPreferencesListener,
): () => void {
  return tradeSettingsStore.subscribe((state, previousState) => {
    const next = selectOrderPanelPreferences(state);
    const previous = selectOrderPanelPreferences(previousState);
    const keys = Object.keys(next) as Array<keyof OrderPanelPreferences>;
    if (keys.every((key) => next[key] === previous[key])) return;
    listener(next);
  });
}

/** 当前配色档。 */
export function useColorPreference(): ColorPreference {
  return tradeSettingsStore((s) => s.colorPreference);
}

/** 写配色档（非反应式）——两壳设置面共用同一写入口。 */
export function setColorPreference(preference: ColorPreference): void {
  tradeSettingsStore.getState().set("colorPreference", preference);
}

/** 当前涨跌方向：`cool` 冷色涨 / `warm` 暖色涨。 */
export function useUpTone(): UpTone {
  return tradeSettingsStore((s) => s.upTone);
}

/** 写涨跌方向（非反应式）。 */
export function setUpTone(upTone: UpTone): void {
  tradeSettingsStore.getState().set("upTone", upTone);
}

/** 成交提示音是否开启（反应式，供抽屉开关读）。 */
export function useSoundEnabled(): boolean {
  return tradeSettingsStore((s) => s.soundEnabled);
}

/** 写成交提示音开关（非反应式）。 */
export function setSoundEnabled(enabled: boolean): void {
  tradeSettingsStore.getState().set("soundEnabled", enabled);
}

/** 是否订阅并展示账户级后台成交通知。 */
export function useBackgroundFillNotificationsEnabled(): boolean {
  return tradeSettingsStore((s) => s.backgroundFillNotificationsEnabled);
}

/** 写后台成交通知开关（非反应式）。 */
export function setBackgroundFillNotificationsEnabled(enabled: boolean): void {
  tradeSettingsStore.getState().set("backgroundFillNotificationsEnabled", enabled);
}

/** 下单前是否弹二次确认窗（反应式，供抽屉开关与下单表单读）。 */
export function useConfirmBeforeOrder(): boolean {
  return tradeSettingsStore((s) => s.confirmBeforeOrder);
}

/** 写下单确认开关——供弹窗「不再提示」与外部 context 走 index 调用（非反应式）。 */
export function setConfirmBeforeOrder(on: boolean): void {
  tradeSettingsStore.getState().set("confirmBeforeOrder", on);
}

/** 市价平仓是否跳过确认（反应式，供抽屉开关、平仓弹窗「不再提示」、持仓动作编排读）。 */
export function useSkipMarketCloseConfirm(): boolean {
  return tradeSettingsStore((s) => s.skipMarketCloseConfirm);
}

/** 写市价平仓 skip 开关（非反应式）。 */
export function setSkipMarketCloseConfirm(skip: boolean): void {
  tradeSettingsStore.getState().set("skipMarketCloseConfirm", skip);
}

/** 反向开仓是否跳过确认（反应式，供抽屉开关、反手弹窗「不再提示」、持仓动作编排读）。 */
export function useSkipReverseConfirm(): boolean {
  return tradeSettingsStore((s) => s.skipReverseConfirm);
}

/** 写反向开仓 skip 开关（非反应式）。 */
export function setSkipReverseConfirm(skip: boolean): void {
  tradeSettingsStore.getState().set("skipReverseConfirm", skip);
}

/** Close All 确认键是否改为长按提交（反应式，供两壳设置开关与 Close All 确认面读）。 */
export function useHoldToCloseAll(): boolean {
  return tradeSettingsStore((s) => s.holdToCloseAll);
}

/** 写 Hold to Close All Positions 开关。 */
export function setHoldToCloseAll(enabled: boolean): void {
  tradeSettingsStore.getState().set("holdToCloseAll", enabled);
}

/**
 * 是否隐藏全部金额类数字（反应式）——ADR-0137 全仓唯一隐私眼睛：账户权益 / 余额 / 持仓名义
 * 价值 / 保证金 / PnL / ROE / 分配金额同开同关，供两壳所有金额展示读。
 */
export function useHideBalances(): boolean {
  return tradeSettingsStore((s) => s.hideBalances);
}

/**
 * 写隐藏余额开关（非反应式）。露出给壳，是为了让「隐私眼睛」这类页内快捷开关**复用同一个
 * 用户级偏好**——两个各写各的开关是 ADR-0137 明确否决的形态。
 */
export function setHideBalances(hide: boolean): void {
  tradeSettingsStore.getState().set("hideBalances", hide);
}

/** 是否展示经净化的技术错误详情。 */
export function useDisplayVerboseErrors(): boolean {
  return tradeSettingsStore((state) => state.displayVerboseErrors);
}

/** 写技术错误详情开关。 */
export function setDisplayVerboseErrors(enabled: boolean): void {
  tradeSettingsStore.getState().set("displayVerboseErrors", enabled);
}

/** 盘口档位变化 flash 是否开启（反应式，供设置开关与盘口装配读）。 */
export function useAnimateOrderBook(): boolean {
  return tradeSettingsStore((state) => state.animateOrderBook);
}

/** 写 Animate Order Book 开关。 */
export function setAnimateOrderBook(enabled: boolean): void {
  tradeSettingsStore.getState().set("animateOrderBook", enabled);
}

/** K 线是否画本账户成交 B/S 标记（反应式，供设置开关与图表标记装配读）。 */
export function useShowBuysAndSellsOnChart(): boolean {
  return tradeSettingsStore((state) => state.showBuysAndSellsOnChart);
}

/** 写 Show Buys and Sells on Chart 开关。 */
export function setShowBuysAndSellsOnChart(enabled: boolean): void {
  tradeSettingsStore.getState().set("showBuysAndSellsOnChart", enabled);
}

/** Transaction Delay Protection 是否开启（反应式，供两壳设置面开关读）。 */
export function useTransactionDelayProtection(): boolean {
  return tradeSettingsStore((state) => state.transactionDelayProtection);
}

/** 写 Transaction Delay Protection 开关。 */
export function setTransactionDelayProtection(enabled: boolean): void {
  tradeSettingsStore.getState().set("transactionDelayProtection", enabled);
}

/**
 * 把 Transaction Delay Protection 开关注入壳传入的 `TransactionExpiry` 并跟随变化——真值在本 store，
 * expiry 只持有当前值供签名时读（exchange client 每次签名现取，开关变化无需重建 client）。
 * 壳在 bootstrap 以自己平台运行时的 `transactionExpiry` 启动一次（ADR-0323 §3）。
 */
export function startTransactionExpiryBridge(transactionExpiry: TransactionExpiry): () => void {
  transactionExpiry.setEnabled(tradeSettingsStore.getState().transactionDelayProtection);
  return tradeSettingsStore.subscribe((state) => {
    transactionExpiry.setEnabled(state.transactionDelayProtection);
  });
}

/** 数字展示分隔符档（反应式）——设置面板读它，壳拿它当展示树的重挂键。 */
export function useNumberFormat(): NumberFormat {
  return tradeSettingsStore((state) => state.numberFormat);
}

/** 写数字展示分隔符档。 */
export function setNumberFormat(format: NumberFormat): void {
  tradeSettingsStore.getState().set("numberFormat", format);
}

/** 一键 Reset：只把数字格式回默认档，不波及同 tab 其它偏好（对齐官方地球菜单的 Reset）。 */
export function resetNumberFormat(): void {
  tradeSettingsStore.getState().set("numberFormat", TRADE_SETTINGS_DEFAULTS.numberFormat);
}

/**
 * 把偏好推给壳传入的写口并跟随变化——偏好的唯一真值在本 store，kernel 数字门面
 * （`numberFormatConfig`）只持有当前档位供纯函数读。壳在 storage 恢复后、首渲前启动一次，
 * 写口即 `numberFormatConfig.set`：门面的写只准在壳 boot（ADR-0323 §3），本包只读不写。
 */
export function startNumberFormatBridge(apply: (format: NumberFormat) => void): () => void {
  apply(tradeSettingsStore.getState().numberFormat);
  return tradeSettingsStore.subscribe((state) => {
    apply(state.numberFormat);
  });
}

/** 下单区市价单最大滑点（bps，反应式）——下单表单 footer 与设置面板共读同一值。 */
export function useMaxSlippageBps(): number {
  return tradeSettingsStore((s) => s.maxSlippageBps);
}

/** 快照（非反应式）——供非 React 提交路径即时读当前设置。 */
export function maxSlippageBpsSnapshot(): number {
  return tradeSettingsStore.getState().maxSlippageBps;
}

/** 写最大滑点（非反应式）；入参夹到合法区间，脏值不落库。 */
export function setMaxSlippageBps(bps: number): void {
  tradeSettingsStore.getState().set("maxSlippageBps", clampMaxSlippageBps(bps));
}

export function useQuickOrderPreferences(): QuickOrderPreferences {
  return tradeSettingsStore(
    useShallow((s) => ({
      enabled: s.quickOrderEnabled,
      floatingEnabled: s.quickOrderFloatingEnabled,
      plusEnabled: s.quickOrderPlusEnabled,
      floatingPosition: s.quickOrderFloatingPosition,
    })),
  );
}

export function setQuickOrderEnabled(enabled: boolean): void {
  tradeSettingsStore.getState().set("quickOrderEnabled", enabled);
}

export function setQuickOrderFloatingEnabled(enabled: boolean): void {
  tradeSettingsStore.getState().set("quickOrderFloatingEnabled", enabled);
}

export function setQuickOrderPlusEnabled(enabled: boolean): void {
  tradeSettingsStore.getState().set("quickOrderPlusEnabled", enabled);
}

export function setQuickOrderFloatingPosition(position: QuickOrderFloatingPosition): void {
  tradeSettingsStore.getState().set("quickOrderFloatingPosition", position);
}

/**
 * 当前配色档解析出的 K线涨/跌色（反应式，供交易页 surface 喂给 TradingView widget）。
 * useShallow 比较 {up,down} 值——仅配色档/方向变化时才触发下游重建，非任意 store 字段。
 */
export function useCandleColors(): CandleColors {
  return tradeSettingsStore(useShallow((s) => resolveCandleColors(s.colorPreference, s.upTone)));
}
