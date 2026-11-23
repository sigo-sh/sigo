/**
 * withdrawalFlowStore — Withdrawal Flow 的持久 store（ADR-0156 决策 1，与 depositFlowStore 同构）。
 *
 * Flow 属于 master 账户，不属于弹窗：关弹窗、换页、刷新都不终止它。按「网络 + master 地址（小写）」
 * 分键——同一地址在 mainnet 提交的提现放到 testnet 链上永远等不到入账。同一键同一时刻至多一条 Flow。
 *
 * 只持久化签名之后的 Flow（`confirming` / `processing` / `arrived`）：`signing` 阶段的钱包请求随页面一起消失，
 * 留着只会是一条永远不前进的僵尸 Flow；`confirming` 落盘后刷新继续核实。
 *
 * 「核实确认没发出」的结论只在内存里留给表单（`notSentKeys`）：它说明的是本次会话里刚结束的那笔，
 * 刷新后表单是空的，不必再提示。
 *
 * 平台 storage 由壳注入（`bindFundsDeviceStorage`），headless 不依赖 browser global。
 */
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { combine, persist } from "zustand/middleware";

import type { Network } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";
import {
  advanceWithdrawalFlow,
  beginWithdrawalFlow,
  type WithdrawalFlow,
  type WithdrawalFlowEvent,
  type WithdrawalFlowIntent,
} from "../../domain/withdrawal-flow/WithdrawalFlow";
import {
  matchWithdrawalArrival,
  matchWithdrawalLedgerReceipt,
  verifyWithdrawalSubmission,
  type WithdrawalArrivalRecord,
} from "../../domain/withdrawal-flow/withdrawalMatch";
import { createFundsJSONStorage } from "./fundsDeviceStorage";

/** 每个键保留的已认领入账键上限：只需挡住紧邻的前几条 Flow 复用同一笔入账。 */
const CLAIMED_ARRIVAL_LIMIT = 20;

export interface PersistedWithdrawalFlowState {
  readonly flows: Readonly<Record<string, WithdrawalFlow>>;
  /** 已被 Flow 认领过的目标链入账（`<txHash>:<logIndex>` / HyperEVM system tx hash，小写），按键分组。 */
  readonly claimedArrivals: Readonly<Record<string, readonly string[]>>;
}

export interface WithdrawalFlowState extends PersistedWithdrawalFlowState {
  /** 核实确认「没发出」而结束的键（不落盘）：表单据此说「Nothing was sent」、放行重试。 */
  readonly notSentKeys: Readonly<Record<string, true>>;
}

const INITIAL: WithdrawalFlowState = { flows: {}, claimedArrivals: {}, notSentKeys: {} };

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function withdrawalFlowKey(network: Network, account: string): string {
  return `${network}:${account.toLowerCase()}`;
}

export const withdrawalFlowStore = create(
  persist(
    combine(INITIAL, (set, get) => {
      const dispatch = (key: string, event: WithdrawalFlowEvent) => {
        const current = get().flows[key];
        if (current === undefined) return;
        const next = advanceWithdrawalFlow(current, event);
        if (next === current) return;
        const rest = withoutKey(get().flows, key);
        const claimed = get().claimedArrivals[key] ?? [];
        set({
          flows: next === null ? rest : { ...rest, [key]: next },
          notSentKeys:
            event.type === "confirmedNotSent"
              ? { ...get().notSentKeys, [key]: true }
              : get().notSentKeys,
          // 到账复查翻转（`arrivalHeld`）的 system tx 同样认领：它确实是本笔，不能被下一笔复用。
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
        /** 发起一条 Flow（`signing`）。同键若有 Flow 则被取代：调用方（表单）只在没有进行中 Flow 时可达。 */
        begin: (key: string, intent: WithdrawalFlowIntent) => {
          set({
            flows: { ...get().flows, [key]: beginWithdrawalFlow(intent) },
            notSentKeys: withoutKey(get().notSentKeys, key),
          });
        },
        dispatch,
        /** 表单已读过「没发出」的结论（关弹窗 / 换路线）：不再提示。 */
        dismissNotSent: (key: string) => {
          if (get().notSentKeys[key]) set({ notSentKeys: withoutKey(get().notSentKeys, key) });
        },
        /**
         * 拿一批账本条目推进本键的 Flow。幂等。
         * - `confirming`：核实是否已发出（`readStartedAt` 为完整读取的发起时刻；WS 推送传 `null`，只能判已发出）。
         * - 已接受的 CCTP / HyperEVM Flow：记下 HL 交易 hash（HyperEVM 连同账本上的 HyperCore 费用）。
         */
        applyLedgerEntries: (
          key: string,
          entries: readonly FundsLedgerEntry[],
          readStartedAt: number | null = null,
        ) => {
          const flow = get().flows[key];
          if (flow === undefined) return;
          if (flow.stage === "confirming") {
            const verdict = verifyWithdrawalSubmission(flow, entries, readStartedAt);
            if (verdict.kind === "sent") {
              dispatch(key, {
                type: "submissionConfirmed",
                ledgerHash: verdict.ledgerHash,
                ledgerFee: verdict.ledgerFee,
              });
            } else if (verdict.kind === "notSent") {
              dispatch(key, { type: "confirmedNotSent" });
            }
            return;
          }
          const receipt = matchWithdrawalLedgerReceipt(flow, entries);
          if (receipt !== null) dispatch(key, { type: "ledgerConfirmed", ...receipt });
        },
        /**
         * 拿一批目标链入账尝试认领本键的 `processing` / `confirming` Flow；命中即转 `arrived`，
         * HyperEVM 到账复查翻转则停在 `processing` 并派生 `unverified`（`arrivalHeld`）。幂等。
         */
        applyArrivals: (key: string, records: readonly WithdrawalArrivalRecord[]) => {
          const flow = get().flows[key];
          if (flow === undefined) return;
          const match = matchWithdrawalArrival(flow, records, get().claimedArrivals[key] ?? []);
          if (match === null) return;
          dispatch(key, {
            type: match.kind === "arrived" ? "arrived" : "arrivalHeld",
            arrival: match.arrival,
          });
        },
      };
    }),
    {
      name: "funds-withdrawal-flow",
      version: 3,
      migrate: migrateWithdrawalFlowState,
      storage: createFundsJSONStorage<PersistedWithdrawalFlowState>(),
      partialize: (state): PersistedWithdrawalFlowState => ({
        flows: Object.fromEntries(
          Object.entries(state.flows).filter(([, flow]) => flow.stage !== "signing"),
        ),
        claimedArrivals: state.claimedArrivals,
      }),
      skipHydration: true,
    },
  ),
);

/**
 * 逐版本补字段（zustand 只在落盘版本与当前不一致时调用 migrate）：
 * - v1 → v2：已提交的 Flow 多了 `ledgerFee`，`processing` 多了 `heldArrival`（ADR-0159 接入 HyperEVM）。
 *   v1 只有 Arbitrum 路线，两者都补 `null`。
 * - v2 → v3：Flow 多了 `master`（ADR-0160 目的地址与 master 拆分）。v2 的目的地址恒为 master，按它回填。
 */
function migrateWithdrawalFlowState(
  persisted: unknown,
  version: number,
): PersistedWithdrawalFlowState {
  const state = persisted as PersistedWithdrawalFlowState;
  const flows = Object.entries(state.flows ?? {}).map(([key, flow]) => {
    let migrated = flow;
    if (version < 2) {
      migrated = {
        ...migrated,
        ...(migrated.stage === "signing" ? {} : { ledgerFee: null }),
        ...(migrated.stage === "processing" ? { heldArrival: null } : {}),
      };
    }
    if (version < 3) migrated = { ...migrated, master: migrated.destination };
    return [key, migrated] as const;
  });
  return {
    ...state,
    claimedArrivals: state.claimedArrivals ?? {},
    flows: Object.fromEntries(flows),
  };
}

/**
 * 持久化的 Flow 是否已从设备 storage 恢复完毕（storage 失败降级也算完毕）。异步 storage 的壳（mobile）
 * 拿它进启动门：恢复前读不到进行中的 Flow，提现屏会先闪表单、放行同一账户的第二笔提现。
 */
export function useWithdrawalFlowHydrated(): boolean {
  return useSyncExternalStore(
    (onChange) => withdrawalFlowStore.persist.onFinishHydration(onChange),
    () => withdrawalFlowStore.persist.hasHydrated(),
  );
}

/**
 * 某键的 Flow（响应式）。⚠️ 必须经 `use*` 包装读，不能裸调 store——裸调会被 React Compiler
 * 误记忆化而漏更新（仓库既有教训，见 prediction `depositBaseline`）。
 */
export function useStoredWithdrawalFlow(key: string | null): WithdrawalFlow | undefined {
  return withdrawalFlowStore((state) => (key === null ? undefined : state.flows[key]));
}

/** 某键最近一笔是否经核实确认「没发出」（响应式，同上须经 `use*` 读）。 */
export function useWithdrawalNotSent(key: string | null): boolean {
  return withdrawalFlowStore((state) => (key === null ? false : state.notSentKeys[key] === true));
}
