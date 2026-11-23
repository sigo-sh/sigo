/**
 * useDepositFlow — 读当前账户的 Deposit Flow，并在 `crediting` 期间按 HL 账本判到账（ADR-0155）。
 *
 * - 状态住 `depositFlowStore`（持久化、按网络 + master 地址分键），本 hook 挂载与否不影响 Flow 存续；
 *   发起 / 上链 / 拒签由 `useDeposit` 在 mutation 生命周期里写入。
 * - `crediting` 时订阅 `userNonFundingLedgerUpdates`（经 funds runtime 注入的 shared-kernel 单连接），
 *   并用 info 接口从 `submittedAt − 容差` 定时补查（WS 会丢推送，补查才是兜底，见 `useFundsLedgerWatch`）；
 *   匹配命中即转 `credited`。
 *   equity 不参与判定——持仓浮盈上涨不会被当成到账。
 * - `slow` 按时间派生（阈值按 route），到点定时重渲染一次；它不是终态，之后照常可转 `credited`。
 * - `crediting` 时同时等来源链 tx 的 receipt（经 funds runtime 注入的读源）：回滚即转 `reverted`
 *   终态（资金未动），否则 Flow 会在 `slow` 里永远等下去（ADR-0158 决策 4）。
 */
import { useEffect, useState } from "react";

import { useAccountMode } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type Address,
} from "@sigla/shared-kernel";

import {
  creditDestinationFor,
  type CreditDestination,
} from "../../../domain/deposit-flow/creditDestination";
import {
  depositFlowCreditEta,
  depositFlowLedgerPollMs,
  depositFlowPhase,
  depositFlowSlowAt,
  type CreditingDepositFlow,
  type DepositFlowCreditEta,
  type DepositFlowOrigin,
  type DepositFlowPhase,
  type DepositFlowRouteId,
  type DepositFlowSigningStep,
  type DepositFlowSourceNetwork,
} from "../../../domain/deposit-flow/DepositFlow";
import { DEPOSIT_LEDGER_CLOCK_SKEW_MS } from "../../../domain/deposit-flow/depositLedgerMatch";
import { depositSourceTxUrl } from "../../../domain/deposit-flow/depositSourceExplorer";
import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import type { DepositSourceReceiptSource, FundsLedgerSource } from "../../providers/fundsRuntime";
import { useFundsRuntime } from "../../providers/fundsRuntimeSlot";
import {
  depositFlowKey,
  depositFlowStore,
  useStoredDepositFlow,
} from "../../stores/depositFlowStore";
import { useFundsLedgerWatch } from "../useFundsLedgerWatch";

export interface DepositFlowView {
  readonly phase: DepositFlowPhase;
  /** 用户提交额。 */
  readonly amount: string;
  /** 账本实际到账额（`credited` 才有；CCTP 为扣费后）。 */
  readonly creditedAmount: string | null;
  readonly asset: string;
  readonly sourceNetwork: DepositFlowSourceNetwork;
  readonly routeId: DepositFlowRouteId;
  /** 常规到账时长档位（按 route，与 `slow` 阈值同源）；壳据此选文案。 */
  readonly creditEta: DepositFlowCreditEta;
  /** 资金来源：用户钱包签名，或 embedded 收款地址经自动桥（时间线第一步文案按它分）。 */
  readonly origin: DepositFlowOrigin;
  /** 签名阶段的子步骤（HyperEVM approve → deposit）；单签或非签名阶段为 `null`。 */
  readonly signingStep: DepositFlowSigningStep | null;
  /** 来源链 tx（自动桥时为桥 tx）；`signing` 时为 `null`。 */
  readonly txHash: `0x${string}` | null;
  /** 来源链 tx 的区块浏览器链接；没有 tx 或该网络没有浏览器时 `null`。 */
  readonly sourceTxUrl: string | null;
  /** 入账目的地（按账户模式 + route 派生）；模式未读到时 `null`。 */
  readonly destination: CreditDestination | null;
}

export interface DepositFlowControl {
  readonly flow: DepositFlowView | null;
  /** 已到账 / 已回滚后用户确认（Start trading / Deposit more / Try again）：结束本次 Flow。 */
  finish: () => void;
}

export function useDepositFlow(masterAddress: Address | null | undefined): DepositFlowControl {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const key = masterAddress ? depositFlowKey(currentNetwork, masterAddress) : null;
  const stored = useStoredDepositFlow(key);
  const { ledger, depositSourceReceipts } = useFundsRuntime();
  const { data: accountMode } = useAccountMode(
    masterAddress ?? undefined,
    stored === undefined ? IDLE_MARKET_DATA_DEMAND : ACTIVE_MARKET_DATA_DEMAND,
  );

  const slowAt = stored === undefined ? null : depositFlowSlowAt(stored);
  const now = useSlowClock(slowAt);
  useDepositLedgerWatch(
    key,
    masterAddress,
    stored?.stage === "crediting" ? stored : null,
    network.getCoreDepositWalletAddress(),
    ledger,
  );
  useDepositSourceReceiptWatch(
    key,
    stored?.stage === "crediting" ? stored.txHash : null,
    stored?.sourceNetwork ?? null,
    depositSourceReceipts,
  );

  const finish = () => {
    if (key !== null) depositFlowStore.getState().dispatch(key, { type: "finished" });
  };

  if (stored === undefined) return { flow: null, finish };

  const txHash = stored.stage === "signing" ? null : stored.txHash;
  return {
    flow: {
      phase: depositFlowPhase(stored, now),
      amount: stored.amount,
      creditedAmount: stored.stage === "credited" ? stored.credit.amount : null,
      asset: stored.asset,
      sourceNetwork: stored.sourceNetwork,
      routeId: stored.routeId,
      creditEta: depositFlowCreditEta(stored.routeId),
      origin: stored.origin,
      signingStep: stored.stage === "signing" ? stored.signingStep : null,
      txHash,
      sourceTxUrl:
        txHash === null ? null : depositSourceTxUrl(stored.sourceNetwork, currentNetwork, txHash),
      destination: creditDestinationFor(accountMode, stored.routeId),
    },
    finish,
  };
}

/** `slow` 的派生时钟：只在跨过阈值那一刻重渲染一次，不做逐秒 tick。 */
function useSlowClock(slowAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (slowAt === null) return;
    const delay = slowAt - Date.now();
    if (delay <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(id);
  }, [slowAt]);
  return now;
}

/**
 * 到账检测：只在 `crediting` 期间挂。WS 推送与定时补查同一个匹配器，补查节奏按 route 取
 * （`depositFlowLedgerPollMs`），一直查到 Flow 离开 `crediting`。
 */
function useDepositLedgerWatch(
  key: string | null,
  masterAddress: Address | null | undefined,
  crediting: CreditingDepositFlow | null,
  coreDepositWallet: Address,
  ledger: FundsLedgerSource,
): void {
  const applyEntries = (entries: readonly FundsLedgerEntry[]) => {
    if (key === null || !masterAddress) return;
    depositFlowStore
      .getState()
      .applyLedgerEntries(key, entries, { account: masterAddress, coreDepositWallet });
  };
  useFundsLedgerWatch({
    ledger,
    user: key === null ? null : masterAddress,
    startTime: crediting === null ? null : crediting.submittedAt - DEPOSIT_LEDGER_CLOCK_SKEW_MS,
    pollIntervalMs: (nowMs) =>
      crediting === null
        ? null
        : depositFlowLedgerPollMs(crediting.routeId, crediting.submittedAt, nowMs),
    onPush: applyEntries,
    onRead: applyEntries,
    label: "deposit",
  });
}

/** 来源 tx 回滚检测（外部系统：来源链 RPC）；只在 `crediting` 期间等一次 receipt。 */
function useDepositSourceReceiptWatch(
  key: string | null,
  txHash: `0x${string}` | null,
  sourceNetwork: DepositFlowSourceNetwork | null,
  receipts: DepositSourceReceiptSource,
): void {
  useEffect(() => {
    if (key === null || txHash === null || sourceNetwork === null) return;
    let cancelled = false;
    receipts
      .wait(sourceNetwork, txHash)
      .then((status) => {
        if (!cancelled && status === "reverted") {
          depositFlowStore.getState().dispatch(key, { type: "sourceReverted" });
        }
      })
      // 读不到 receipt（超时 / RPC 故障）不改变 Flow：账本仍是到账主判据，这里只记一笔。
      .catch((error: unknown) => {
        console.warn("[funds] deposit source receipt watch failed:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [key, txHash, sourceNetwork, receipts]);
}
