/**
 * useCoreEvmTransferFlow — 读当前账户的账户内划转 Flow；`useCoreEvmTransferFlowWatch` 负责判到账（ADR-0238）。
 *
 * - 状态住 `coreEvmTransferFlowStore`（持久化、按网络 + master 分键）：关弹窗 / sheet、刷新后都能接着跟踪。
 *   发起与提交结果由 `useCoreEvmTransfer` 在提交编排里写入。
 * - 检测随常驻的持有方走（web layout / mobile 根布局各挂一份 `useCoreEvmTransferFlowWatch`）；弹窗 / sheet 只读视图，
 *   不再挂第二份检测——那只会让 HyperEVM RPC / HL info 轮询翻倍。
 * - Spot→EVM：每 3 s 经 funds runtime 注入的读源扫 system tx（首轮立即），匹配命中即 `arrived`，复查会 revert 即
 *   `unverified`。EVM→Spot：等用户 tx 的 receipt（revert 即 `failed`），同时订阅 + 补查 HL 账本找 `spotTransfer` 入账。
 * - 到账后让 HyperEVM 余额查询失效（Core 余额由 WS 推送自己更新）。
 */
import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import { asAddress, type Address } from "@sigla/shared-kernel";

import {
  CORE_EVM_TRANSFER_CLOCK_SKEW_MS,
  coreEvmTransferFlowAwaitingArrival,
  coreEvmTransferFlowCanEndTracking,
  coreEvmTransferFlowMatchedArrival,
  coreEvmTransferFlowNextChangeAt,
  coreEvmTransferFlowPhase,
  type CoreEvmTransferDirection,
  type CoreEvmTransferFlow,
  type CoreEvmTransferFlowAsset,
  type CoreEvmTransferFlowPhase,
} from "../../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import { HYPEREVM_EXPLORER_URL } from "../../../domain/hyperEvmExplorer";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import type {
  CoreEvmTransferArrivalSource,
  DepositSourceReceiptSource,
} from "../../providers/fundsRuntime";
import { useFundsRuntime } from "../../providers/fundsRuntimeSlot";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
  useStoredCoreEvmTransferFlow,
} from "../../stores/coreEvmTransferFlowStore";
import { useFundsLedgerWatch } from "../useFundsLedgerWatch";

/** HyperEVM 约 1 s 一块、到账约 1 s：3 s 一轮（每轮至多一个 batch，限流时读源自己退避）。 */
export const CORE_EVM_TRANSFER_ARRIVAL_POLL_MS = 3_000;
/** EVM→Spot 账本补查间隔与窗口：入账与出块同秒（FINDINGS 结论 6），2 分钟后只靠 WS 与回前台补查。 */
const CORE_EVM_TRANSFER_LEDGER_POLL_MS = 3_000;
const CORE_EVM_TRANSFER_LEDGER_POLL_WINDOW_MS = 120_000;
/** 到账后失效的 HyperEVM 余额查询前缀（`useCoreEvmTransfer` 的 balances 查询键）。 */
const EVM_BALANCES_QUERY_KEY = ["funds", "core-evm", "balances"] as const;

export interface CoreEvmTransferFlowView {
  readonly phase: CoreEvmTransferFlowPhase;
  readonly direction: CoreEvmTransferDirection;
  readonly asset: CoreEvmTransferFlowAsset;
  readonly amount: string;
  /** EVM→Spot 的用户 tx hash 与链接（HyperEVM testnet 无浏览器为 `null`）。 */
  readonly evmTxHash: `0x${string}` | null;
  readonly evmTxUrl: string | null;
  /**
   * 目的侧入账 hash：Spot→EVM 为 system tx（浏览器打不开它，ADR-0159 决策 10 ⇒ 无链接）、
   * EVM→Spot 为 HL 账本 hash（给 HL explorer 链接）。`unverified` 时为匹配到的那条 system tx。
   */
  readonly arrivalTxHash: string | null;
  readonly arrivalTxUrl: string | null;
  /** master 在 HL explorer 上的账户历史（核对用）。 */
  readonly hlHistoryUrl: string;
  readonly canEndTracking: boolean;
}

export interface CoreEvmTransferFlowControl {
  readonly flow: CoreEvmTransferFlowView | null;
  /** 看完结论（到账 / 失败 / 未核实）后确认：结束本次 Flow。 */
  finish(): void;
  /** 过了结束阈值仍没到账时放弃跟踪：结束本次 Flow；阈值前调用无效。 */
  endTracking(): void;
}

export function useCoreEvmTransferFlow(
  masterAddress: Address | null | undefined,
): CoreEvmTransferFlowControl {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const key = masterAddress ? coreEvmTransferFlowKey(currentNetwork, masterAddress) : null;
  const stored = useStoredCoreEvmTransferFlow(key);
  const now = useFlowClock(stored);

  const finish = () => {
    if (key !== null) coreEvmTransferFlowStore.getState().dispatch(key, { type: "finished" });
  };
  const endTracking = () => {
    if (key !== null) {
      coreEvmTransferFlowStore
        .getState()
        .dispatch(key, { type: "trackingEnded", nowMs: Date.now() });
    }
  };
  if (stored === undefined) return { flow: null, finish, endTracking };

  const evmTxHash = stored.stage === "signing" ? null : stored.evmTxHash;
  const explorer = HYPEREVM_EXPLORER_URL[currentNetwork];
  const arrival = coreEvmTransferFlowMatchedArrival(stored);
  return {
    flow: {
      phase: coreEvmTransferFlowPhase(stored, now),
      direction: stored.direction,
      asset: stored.asset,
      amount: stored.amount,
      evmTxHash,
      evmTxUrl: evmTxHash === null || explorer === null ? null : `${explorer}/tx/${evmTxHash}`,
      arrivalTxHash: arrival?.txHash ?? null,
      arrivalTxUrl:
        arrival !== null && stored.direction === "evmToCore"
          ? network.getExplorerTxUrl(arrival.txHash)
          : null,
      hlHistoryUrl: network.getExplorerAddressUrl(asAddress(stored.master)),
      canEndTracking: coreEvmTransferFlowCanEndTracking(stored, now),
    },
    finish,
    endTracking,
  };
}

/**
 * 到账检测的常驻持有方：壳在不随弹窗卸载的位置挂一份（web layout / mobile 根布局）。
 */
export function useCoreEvmTransferFlowWatch(masterAddress: Address | null | undefined): void {
  const currentNetwork = useCurrentNetwork();
  const key = masterAddress ? coreEvmTransferFlowKey(currentNetwork, masterAddress) : null;
  const stored = useStoredCoreEvmTransferFlow(key);
  const { ledger, coreEvmTransferArrivals, depositSourceReceipts } = useFundsRuntime();
  const queryClient = useQueryClient();
  const waiting =
    stored !== undefined && coreEvmTransferFlowAwaitingArrival(stored) ? stored : null;
  const onArrived = () => {
    void queryClient.invalidateQueries({ queryKey: EVM_BALANCES_QUERY_KEY });
  };

  useSystemTxArrivalWatch(
    key,
    masterAddress,
    waiting?.direction === "coreToEvm" ? waiting : null,
    coreEvmTransferArrivals,
    onArrived,
  );
  useEvmTxReceiptWatch(
    key,
    waiting?.direction === "evmToCore" && waiting.evmTxStatus === "pending"
      ? waiting.evmTxHash
      : null,
    depositSourceReceipts,
  );
  const ledgerSince = waiting?.direction === "evmToCore" ? waiting.submittedAt : null;
  useFundsLedgerWatch({
    ledger,
    user: key === null ? null : masterAddress,
    startTime: ledgerSince === null ? null : ledgerSince - CORE_EVM_TRANSFER_CLOCK_SKEW_MS,
    pollIntervalMs: (nowMs) =>
      ledgerSince !== null && nowMs - ledgerSince <= CORE_EVM_TRANSFER_LEDGER_POLL_WINDOW_MS
        ? CORE_EVM_TRANSFER_LEDGER_POLL_MS
        : null,
    onPush: (entries) => {
      if (key !== null) applyLedger(key, entries, onArrived);
    },
    onRead: (entries) => {
      if (key !== null) applyLedger(key, entries, onArrived);
    },
    label: "core-evm transfer",
  });
}

function applyLedger(
  key: string,
  entries: readonly FundsLedgerEntry[],
  onArrived: () => void,
): void {
  coreEvmTransferFlowStore.getState().applyLedgerEntries(key, entries);
  if (coreEvmTransferFlowStore.getState().flows[key]?.stage === "arrived") onArrived();
}

/** Spot→EVM：轮询 system tx（外部系统：HyperEVM RPC），首轮立即执行。 */
function useSystemTxArrivalWatch(
  key: string | null,
  masterAddress: Address | null | undefined,
  flow: Extract<CoreEvmTransferFlow, { stage: "processing" }> | null,
  arrivals: CoreEvmTransferArrivalSource,
  onArrived: () => void,
): void {
  const asset = flow?.asset ?? null;
  const submittedAt = flow?.submittedAt ?? null;
  const handleArrived = useEffectEvent(onArrived);
  useEffect(() => {
    if (key === null || !masterAddress || asset === null || submittedAt === null) return;
    let cancelled = false;
    let inFlight = false;
    const poll = () => {
      if (inFlight) return;
      inFlight = true;
      arrivals
        .read({
          master: masterAddress,
          asset,
          sinceMs: submittedAt - CORE_EVM_TRANSFER_CLOCK_SKEW_MS,
          submittedAt,
        })
        .then((records) => {
          if (cancelled) return;
          coreEvmTransferFlowStore.getState().applySystemTxs(key, records);
          if (coreEvmTransferFlowStore.getState().flows[key]?.stage === "arrived") {
            handleArrived();
          }
        })
        // 单轮失败（RPC 抖动 / 复查读不到）不阻断：下一轮照常重试。
        .catch((error: unknown) => {
          console.warn("[funds] core-evm transfer arrival read failed:", error);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    poll();
    const id = setInterval(poll, CORE_EVM_TRANSFER_ARRIVAL_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [key, masterAddress, asset, submittedAt, arrivals]);
}

/** EVM→Spot：等用户 tx 的 receipt；revert 是确定的失败（钱没离开 EVM）。读不到只记一笔，账本仍是到账判据。 */
function useEvmTxReceiptWatch(
  key: string | null,
  txHash: `0x${string}` | null,
  receipts: DepositSourceReceiptSource,
): void {
  useEffect(() => {
    if (key === null || txHash === null) return;
    let cancelled = false;
    receipts
      .wait("hyperevm", txHash)
      .then((status) => {
        if (!cancelled) {
          coreEvmTransferFlowStore.getState().dispatch(key, { type: "evmTxConfirmed", status });
        }
      })
      .catch((error: unknown) => {
        console.warn("[funds] core-evm transfer receipt watch failed:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [key, txHash, receipts]);
}

/** `slow` / 可结束跟踪的派生时钟：只在跨过阈值那一刻重渲染一次。 */
function useFlowClock(flow: CoreEvmTransferFlow | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const changeAt = flow === undefined ? null : coreEvmTransferFlowNextChangeAt(flow, now);
  useEffect(() => {
    if (changeAt === null) return;
    const delay = Math.max(0, changeAt - Date.now());
    const id = setTimeout(() => setNow(Math.max(Date.now(), changeAt)), delay);
    return () => clearTimeout(id);
  }, [changeAt]);
  return now;
}
