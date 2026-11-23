/**
 * depositFlowStore — Deposit Flow 的持久 store（ADR-0155 决策 1）。
 *
 * Flow 属于 master 账户，不属于弹窗：关弹窗、换页、刷新都不终止它。按「网络 + master 地址（小写）」
 * 分键——ADR 写的是按地址分键，这里多带网络：同一地址在 mainnet 提交的 Flow 放到 testnet 账本上
 * 永远匹配不到，会卡死在 `slow`。同一键同一时刻至多一条 Flow。
 *
 * 只持久化已上链的 Flow（`crediting` / `credited`）：`signing` 阶段的钱包请求随页面一起消失，
 * 刷新后我们再也拿不到它的 tx hash，留着只会是一条永远不前进的僵尸 Flow。
 *
 * 平台 storage 由壳注入（`bindFundsDeviceStorage`），headless 不依赖 browser global。
 */
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { combine, persist } from "zustand/middleware";

import type { Network } from "@sigla/shared-kernel";

import {
  advanceDepositFlow,
  beginDepositFlow,
  submittedDepositFlow,
  type DepositFlow,
  type DepositFlowEvent,
  type DepositFlowIntent,
  type DepositFlowSubmission,
} from "../../domain/deposit-flow/DepositFlow";
import { matchDepositCredit } from "../../domain/deposit-flow/depositLedgerMatch";
import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import { createFundsJSONStorage } from "./fundsDeviceStorage";

/** 每个键保留的已认领账本 hash 上限：只需挡住紧邻的前几条 Flow 复用同一条 CCTP send。 */
const CONSUMED_HASH_LIMIT = 20;

export interface DepositFlowState {
  readonly flows: Readonly<Record<string, DepositFlow>>;
  /** 已被 Flow 认领过的账本 hash（小写），按键分组。 */
  readonly consumedLedgerHashes: Readonly<Record<string, readonly string[]>>;
}

const INITIAL: DepositFlowState = { flows: {}, consumedLedgerHashes: {} };

export function depositFlowKey(network: Network, account: string): string {
  return `${network}:${account.toLowerCase()}`;
}

export interface DepositLedgerMatchTarget {
  readonly account: string;
  readonly coreDepositWallet: string;
}

export const depositFlowStore = create(
  persist(
    combine(INITIAL, (set, get) => {
      const dispatch = (key: string, event: DepositFlowEvent) => {
        const current = get().flows[key];
        if (current === undefined) return;
        const next = advanceDepositFlow(current, event);
        if (next === current) return;
        const { [key]: _removed, ...rest } = get().flows;
        const consumed = get().consumedLedgerHashes[key] ?? [];
        set({
          flows: next === null ? rest : { ...rest, [key]: next },
          consumedLedgerHashes:
            event.type === "credited"
              ? {
                  ...get().consumedLedgerHashes,
                  [key]: [...consumed, event.credit.ledgerHash].slice(-CONSUMED_HASH_LIMIT),
                }
              : get().consumedLedgerHashes,
        });
      };

      return {
        /** 发起一条 Flow（`signing`）。调用方保证同键没有进行中的 Flow（有则被新 Flow 取代）。 */
        begin: (key: string, intent: DepositFlowIntent) => {
          set({ flows: { ...get().flows, [key]: beginDepositFlow(intent) } });
        },
        /**
         * 不经 Flow 签名阶段的来源（自动桥；USDT 兑换的 deposit 那一步，签名进度归兑换自己）上链即建一条
         * `crediting` Flow，取代同键旧 Flow。
         * 与 `begin` 同一约定：同一账户至多一条 Flow。
         */
        recordSubmitted: (
          key: string,
          intent: DepositFlowIntent,
          submission: DepositFlowSubmission,
        ) => {
          set({ flows: { ...get().flows, [key]: submittedDepositFlow(intent, submission) } });
        },
        dispatch,
        /** 拿一批账本条目尝试认领本键的 `crediting` Flow；命中即转 `credited`。幂等。 */
        applyLedgerEntries: (
          key: string,
          entries: readonly FundsLedgerEntry[],
          target: DepositLedgerMatchTarget,
        ) => {
          const flow = get().flows[key];
          if (flow === undefined) return;
          const credit = matchDepositCredit(flow, entries, {
            ...target,
            consumedHashes: get().consumedLedgerHashes[key] ?? [],
          });
          if (credit !== null) dispatch(key, { type: "credited", credit });
        },
      };
    }),
    {
      name: "funds-deposit-flow",
      version: 3,
      migrate: migrateDepositFlowState,
      storage: createFundsJSONStorage<DepositFlowState>(),
      partialize: (state): DepositFlowState => ({
        flows: Object.fromEntries(
          Object.entries(state.flows).filter(([, flow]) => flow.stage !== "signing"),
        ),
        consumedLedgerHashes: state.consumedLedgerHashes,
      }),
      skipHydration: true,
    },
  ),
);

/**
 * 逐版本补字段（zustand 只在落盘版本与当前不一致时调用 migrate）：
 * - v1 → v2：Flow 多了 `origin`（SIGLA-931 接入自动桥）。v1 只有 external 钱包签名一种来源，补 `wallet`。
 * - v2 → v3：Flow 多了 `coreSystemAddress`（ADR-0158 接入 HyperEVM）。v2 只有 Arbitrum 路线，补 `null`。
 */
function migrateDepositFlowState(persisted: unknown, version: number): DepositFlowState {
  const state = persisted as DepositFlowState;
  const patch = {
    ...(version < 2 ? { origin: "wallet" as const } : {}),
    ...(version < 3 ? { coreSystemAddress: null } : {}),
  };
  return {
    ...state,
    flows: Object.fromEntries(
      Object.entries(state.flows ?? {}).map(([key, flow]) => [key, { ...flow, ...patch }]),
    ),
  };
}

/**
 * 持久化的 Flow 是否已从设备 storage 恢复完毕（storage 失败降级也算完毕）。异步 storage 的壳（mobile）
 * 拿它进启动门：恢复前读不到进行中的 Flow，充值屏会先闪表单、自动桥门也会短暂敞开。
 */
export function useDepositFlowHydrated(): boolean {
  return useSyncExternalStore(
    (onChange) => depositFlowStore.persist.onFinishHydration(onChange),
    () => depositFlowStore.persist.hasHydrated(),
  );
}

/**
 * 某键的 Flow（响应式）。⚠️ 必须经 `use*` 包装读，不能裸调 store——裸调会被 React Compiler
 * 误记忆化而漏更新（仓库既有教训，见 prediction `depositBaseline`）。
 */
export function useStoredDepositFlow(key: string | null): DepositFlow | undefined {
  return depositFlowStore((state) => (key === null ? undefined : state.flows[key]));
}
