/**
 * coreEvmTransferFlowStore — 账户内划转流程的持久 store（ADR-0238 决策 3，与 withdrawalFlowStore 同构）。
 *
 * Flow 属于 master 账户，不属于弹窗 / sheet：关掉、换页、刷新都不终止它。按「网络 + master 地址（小写）」分键，
 * 同一键同一时刻至多一条 Flow——到账判据按「金额 + 收款人 + 时间」关联，单名额是它的独立防线。
 * 只持久化签名之后的 Flow：`signing` 的钱包请求随页面一起消失，留着只会是永远不前进的僵尸。
 *
 * 平台 storage 由壳注入（`bindFundsDeviceStorage`），headless 不依赖 browser global。
 */
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { combine, persist } from "zustand/middleware";

import type { Network } from "@sigla/shared-kernel";

import {
  advanceCoreEvmTransferFlow,
  beginCoreEvmTransferFlow,
  coreEvmTransferFlowConclusion,
  type CoreEvmTransferConclusion,
  type CoreEvmTransferFlow,
  type CoreEvmTransferFlowEvent,
  type CoreEvmTransferFlowIntent,
} from "../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import {
  matchCoreEvmTransferLedgerCredit,
  matchCoreEvmTransferSystemTx,
  type CoreEvmTransferSystemTxRecord,
} from "../../domain/core-evm-transfer-flow/coreEvmTransferMatch";
import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import { createFundsJSONStorage } from "./fundsDeviceStorage";

/** 每个键保留的已认领入账键上限：只需挡住紧邻的前几条 Flow 复用同一笔入账。 */
const CLAIMED_ARRIVAL_LIMIT = 20;

export interface CoreEvmTransferFlowState {
  readonly flows: Readonly<Record<string, CoreEvmTransferFlow>>;
  /** 已被认领的入账（system tx hash / 账本 hash，小写），按键分组。 */
  readonly claimedArrivals: Readonly<Record<string, readonly string[]>>;
}

const INITIAL: CoreEvmTransferFlowState = { flows: {}, claimedArrivals: {} };

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function coreEvmTransferFlowKey(network: Network, account: string): string {
  return `${network}:${account.toLowerCase()}`;
}

export const coreEvmTransferFlowStore = create(
  persist(
    combine(INITIAL, (set, get) => {
      const dispatch = (key: string, event: CoreEvmTransferFlowEvent) => {
        const current = get().flows[key];
        if (current === undefined) return;
        const next = advanceCoreEvmTransferFlow(current, event);
        if (next === current) return;
        const rest = withoutKey(get().flows, key);
        const claimed = get().claimedArrivals[key] ?? [];
        set({
          flows: next === null ? rest : { ...rest, [key]: next },
          // 复查翻转（`arrivalHeld`）的 system tx 同样认领：它确实是本笔，不能被下一笔复用。
          claimedArrivals:
            event.type === "arrived" || event.type === "arrivalHeld"
              ? {
                  ...get().claimedArrivals,
                  [key]: [...claimed, event.arrival.claimKey].slice(-CLAIMED_ARRIVAL_LIMIT),
                }
              : get().claimedArrivals,
        });
      };

      return {
        /** 发起一条 Flow（`signing`）。调用方只在没有进行中 Flow 时可达；同键旧 Flow 被取代。 */
        begin: (key: string, intent: CoreEvmTransferFlowIntent) => {
          set({ flows: { ...get().flows, [key]: beginCoreEvmTransferFlow(intent) } });
        },
        dispatch,
        /** Spot→EVM：拿一批 system tx 入账尝试认领。幂等。 */
        applySystemTxs: (key: string, records: readonly CoreEvmTransferSystemTxRecord[]) => {
          const flow = get().flows[key];
          if (flow === undefined) return;
          const match = matchCoreEvmTransferSystemTx(
            flow,
            records,
            get().claimedArrivals[key] ?? [],
          );
          if (match === null) return;
          dispatch(key, {
            type: match.kind === "arrived" ? "arrived" : "arrivalHeld",
            arrival: match.arrival,
          });
        },
        /** EVM→Spot：拿一批账本条目尝试认领。幂等。 */
        applyLedgerEntries: (key: string, entries: readonly FundsLedgerEntry[]) => {
          const flow = get().flows[key];
          if (flow === undefined) return;
          const arrival = matchCoreEvmTransferLedgerCredit(
            flow,
            entries,
            get().claimedArrivals[key] ?? [],
          );
          if (arrival !== null) dispatch(key, { type: "arrived", arrival });
        },
      };
    }),
    {
      name: "funds-core-evm-transfer-flow",
      version: 1,
      storage: createFundsJSONStorage<CoreEvmTransferFlowState>(),
      partialize: (state): CoreEvmTransferFlowState => ({
        flows: Object.fromEntries(
          Object.entries(state.flows).filter(([, flow]) => flow.stage !== "signing"),
        ),
        claimedArrivals: state.claimedArrivals,
      }),
      skipHydration: true,
    },
  ),
);

/** 持久化的 Flow 是否已从设备 storage 恢复完毕（异步 storage 的壳拿它进启动门）。 */
export function useCoreEvmTransferFlowHydrated(): boolean {
  return useSyncExternalStore(
    (onChange) => coreEvmTransferFlowStore.persist.onFinishHydration(onChange),
    () => coreEvmTransferFlowStore.persist.hasHydrated(),
  );
}

/** 某键的 Flow（响应式）。⚠️ 必须经 `use*` 包装读，裸调 store 会被 React Compiler 误记忆化而漏更新。 */
export function useStoredCoreEvmTransferFlow(key: string | null): CoreEvmTransferFlow | undefined {
  return coreEvmTransferFlowStore((state) => (key === null ? undefined : state.flows[key]));
}

/**
 * 等某键的 Flow 给出结论（订阅 store，不轮询）。给壳在弹窗 / sheet 关掉后仍能用 toast 告知结果；
 * 页面刷新后 promise 丢失无妨——Flow 已落盘，重开即见。
 */
export function waitForCoreEvmTransferConclusion(key: string): Promise<CoreEvmTransferConclusion> {
  return new Promise((resolve) => {
    const settled = coreEvmTransferFlowConclusion(coreEvmTransferFlowStore.getState().flows[key]);
    if (settled !== null) {
      resolve(settled);
      return;
    }
    const unsubscribe = coreEvmTransferFlowStore.subscribe((state) => {
      const conclusion = coreEvmTransferFlowConclusion(state.flows[key]);
      if (conclusion === null) return;
      unsubscribe();
      resolve(conclusion);
    });
  });
}
