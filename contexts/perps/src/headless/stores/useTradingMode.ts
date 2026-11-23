/**
 * `useTradingMode` —— 下单面板「保证金模式 + 杠杆」的 **per-coin 持久化缓存**。
 *
 * HL 语义上 leverage / marginMode 是按 coin 的账户设置，权威值来自 `activeAssetData.leverage`。
 * 本 store 只承载权威帧未就绪时的只读占位，以及写成功后的短暂乐观反馈。
 * 解析「activeAssetData 权威态 vs Position / 缓存占位 + 钳值 + onlyIsolated」交给 `resolveTradingMode`（见
 * `useResolvedTradingMode`）；本 store 只存原始 UI 选择。写 HL `updateLeverage` 成功后由
 * 调用方 `setSelection` 回写。
 *
 * 🔒 **持久化必须自带兜底**（SIGLA-498）：不能沿用 zustand 默认的 `window.localStorage`。
 * React Native 上 `window` 存在但 `localStorage` 是 `undefined`，`createJSONStorage` 因此拿到
 * `undefined`，**每一次 set 都抛** `Cannot read property 'setItem' of undefined`。这条 store
 * 恰好是改杠杆 / 切保证金模式成功后的乐观回写点，于是异常一路冒到 `mutateAsync`——已被 HL
 * 受理的写在 mobile 上被报成失败（testnet 实测原文即此句）。存储不可用时退回内存即可：
 * 这里本来就只是权威帧未就绪时的只读占位，掉了不影响正确性。
 */
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";

import {
  DEFAULT_LEVERAGE,
  type TradingModeSelection,
} from "../../application/margin/tradingModePolicy";
import type { MarginMode } from "../../domain/entities/Position";

interface TradingModeStore {
  readonly byCoin: Record<string, TradingModeSelection>;
  setLeverage: (coin: string, leverage: number) => void;
  setMarginMode: (coin: string, marginMode: MarginMode) => void;
  setSelection: (coin: string, selection: TradingModeSelection) => void;
}

const memoryStorage: StateStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

/** 有可用的 Web Storage 就用它，其余运行时（RN / 隐私模式下取值即抛）退回内存。 */
export function tradingModeDeviceStorage(): StateStorage {
  try {
    return globalThis.localStorage ?? memoryStorage;
  } catch {
    return memoryStorage;
  }
}

export const useTradingMode = create<TradingModeStore>()(
  persist(
    immer((set) => ({
      byCoin: {},
      setLeverage: (coin, leverage) => {
        set((s) => {
          const cur = s.byCoin[coin];
          s.byCoin[coin] = { leverage, marginMode: cur?.marginMode ?? "cross" };
        });
      },
      setMarginMode: (coin, marginMode) => {
        set((s) => {
          const cur = s.byCoin[coin];
          s.byCoin[coin] = { leverage: cur?.leverage ?? DEFAULT_LEVERAGE, marginMode };
        });
      },
      setSelection: (coin, selection) => {
        set((s) => {
          s.byCoin[coin] = selection;
        });
      },
    })),
    { name: "perp-trading-mode", storage: createJSONStorage(tradingModeDeviceStorage) },
  ),
);
