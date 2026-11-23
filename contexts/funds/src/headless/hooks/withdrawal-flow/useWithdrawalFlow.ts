/**
 * useWithdrawalFlow — 读当前账户的 Withdrawal Flow，结果未知时核实、`processing` 期间判到账（ADR-0156）。
 *
 * - 状态住 `withdrawalFlowStore`（持久化、按网络 + master 地址分键），本 hook 挂载与否不影响 Flow 存续；
 *   发起 / 接受 / 结果未知 / 失败由 `useWithdraw` 在 mutation 生命周期里写入。
 * - `confirming`（提交结果未知）：HL 账本 WS + info 补查核实（FINDINGS §4 A）。命中即 `processing`；核实窗口
 *   结束后发起的补查仍没有即结束 Flow（`notSent`，表单说「Nothing was sent」）；窗口 + 宽限到期还没拿到一次
 *   成功补查即派生 `unverified`（给出人工核对指引与 HL 历史链接），后台照常核实。目标链入账同样能证明已发出。
 * - 到账只看目标链：`processing` 时经 funds runtime 注入的目标链读源轮询目标链上对本笔目的地址的入账
 *   （Arbitrum 入账 / HyperEVM system tx；首轮即补查，刷新后恢复），匹配命中即转 `arrived`；HyperEVM 到账后
 *   复查提交前闸翻转则停在 `unverified`（ADR-0159 决策 9）。HyperCore 扣款 / 账本出账不参与判定。
 * - HL 账本只为 CCTP / HyperEVM 回执取 HL 交易 hash（HyperEVM 连同 HYPE 手续费）：订阅
 *   `userNonFundingLedgerUpdates`（shared-kernel 单连接，与 Deposit Flow 共用一条订阅）并补查。
 *   Legacy 的账本条目 finalize 后才出现、hash 即 Arbitrum tx，不取。
 * - `slow` 按时间派生，到点定时重渲染一次；它不是终态，之后照常可转 `arrived`。
 * - 过了路线的结束阈值仍没到账（判据失配 / 读源长期失败），用户可「结束跟踪」（`endTracking`，SIGLA-944），
 *   Flow 结束、名额放回，壳回到表单；钱可能仍会到账，壳给 HL 历史 / 区块浏览器链接让用户自己核对。
 * - 检测随本 hook 的持有方（常驻的弹窗宿主）走；旁观者（角落 toast）用只读的 `useWithdrawalFlowView`。
 */
import { useEffect, useState } from "react";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import { asAddress, type Address } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../../../domain/ledger/FundsLedgerEntry";
import {
  withdrawalConfirmingEta,
  withdrawalFlowArrivalEta,
  withdrawalFlowCanEndTracking,
  withdrawalFlowFee,
  withdrawalFlowNextChangeAt,
  withdrawalFlowPhase,
  withdrawalFlowUnverifiedReason,
  type WithdrawalConfirmingEta,
  type WithdrawalFlow,
  type WithdrawalFlowArrivalEta,
  type WithdrawalFlowFee,
  type WithdrawalFlowPhase,
  type WithdrawalFlowRouteId,
  type WithdrawalFlowTargetNetwork,
  type WithdrawalFlowUnverifiedReason,
  type WithdrawalSigningStep,
} from "../../../domain/withdrawal-flow/WithdrawalFlow";
import { WITHDRAWAL_CLOCK_SKEW_MS } from "../../../domain/withdrawal-flow/withdrawalMatch";
import {
  withdrawalTargetAddressUrl,
  withdrawalTargetTxUrl,
} from "../../../domain/withdrawal-flow/withdrawalTargetExplorer";
import type { FundsLedgerSource, WithdrawalArrivalSource } from "../../providers/fundsRuntime";
import { useFundsRuntime } from "../../providers/fundsRuntimeSlot";
import {
  useStoredWithdrawalFlow,
  useWithdrawalNotSent,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "../../stores/withdrawalFlowStore";
import { useFundsLedgerWatch } from "../useFundsLedgerWatch";

/**
 * 目标链入账轮询间隔，按路线取：CCTP 实测 10–23 s 到账（FINDINGS §3），6 s 一轮兼顾及时与公共 RPC 配额；
 * Legacy 同读源同节奏；HyperEVM 约 1 s 到账，3 s 一轮（每轮一次 batch，限流时读源自己退避）。
 */
export const WITHDRAWAL_ARRIVAL_POLL_MS: Record<WithdrawalFlowRouteId, number> = {
  cctp: 6_000,
  "legacy-bridge": 6_000,
  hyperevm: 3_000,
};
/** 账本补查间隔与窗口：CCTP 出账接受后 1–2 s 入账本（FINDINGS §3），2 分钟内没补到就只靠 WS。 */
const WITHDRAWAL_LEDGER_POLL_MS = 3_000;
const WITHDRAWAL_LEDGER_POLL_WINDOW_MS = 120_000;
/**
 * 结果未知时的账本补查间隔，按路线取：CCTP 窗口 60 s，每 3 s 一次（FINDINGS §4 A 建议）；
 * Legacy 窗口 15 min、条目 finalize 后才出现，15 s 一次足够，不为它压 HL info 配额。
 */
export const WITHDRAWAL_CONFIRMING_POLL_MS: Record<WithdrawalFlowRouteId, number> = {
  cctp: 3_000,
  "legacy-bridge": 15_000,
  hyperevm: 3_000,
};

export interface WithdrawalFlowView {
  readonly phase: WithdrawalFlowPhase;
  /** `unverified` 的来由（提交结果核实不了 / HyperEVM 到账复查翻转）；非 `unverified` 为 `null`。 */
  readonly unverifiedReason: WithdrawalFlowUnverifiedReason | null;
  /** 常规到账时长档位（壳按档位选文案）。 */
  readonly arrivalEta: WithdrawalFlowArrivalEta;
  /** `confirming` 通常多久有结论（壳按档位选文案）。 */
  readonly confirmingEta: WithdrawalConfirmingEta;
  /** 用户提交额。 */
  readonly amount: string;
  /**
   * 回执的手续费（带币种；`arrived` 才有）：Arbitrum 路线 = 提交额 − 链上实到额（USDC），
   * HyperEVM 路线 = 账本上 HyperCore 收的 HYPE（账本还没核实到为 `null`）。
   */
  readonly fee: WithdrawalFlowFee | null;
  /** 目标链实到额（`arrived` 才有）。 */
  readonly arrivedAmount: string | null;
  readonly asset: string;
  readonly targetNetwork: WithdrawalFlowTargetNetwork;
  readonly routeId: WithdrawalFlowRouteId;
  /** 目标链收款地址（ADR-0160：内嵌钱包的 Arbitrum 提现可以不是 master）。 */
  readonly destination: string;
  /** 目的地址在目标链浏览器上的代币入账页（较慢时给用户自己盯）；无浏览器（HyperEVM testnet）为 `null`。 */
  readonly destinationExplorerUrl: string | null;
  /** 签名阶段的执行计划进度；非 `signing` 为 `null`。 */
  readonly signingStep: WithdrawalSigningStep | null;
  /** HL 交易（CCTP / HyperEVM 账本出账）hash 与链接；Legacy 恒 `null`。 */
  readonly hlTxHash: string | null;
  readonly hlTxUrl: string | null;
  /**
   * 目标链入账 tx 与链接（`arrived` 才有）。HyperEVM 的入账是 system tx，浏览器打不开它的 hash，
   * 链接恒 `null`（ADR-0159 决策 10）。
   */
  readonly targetTxHash: `0x${string}` | null;
  readonly targetTxUrl: string | null;
  /** master 在 HL explorer 上的账户历史（核实无定论时让用户自行核对）。 */
  readonly hlHistoryUrl: string;
  /** 还在等到账且过了路线的结束阈值：壳出「结束跟踪」（`endTracking`）。 */
  readonly canEndTracking: boolean;
}

export interface WithdrawalFlowControl {
  readonly flow: WithdrawalFlowView | null;
  /**
   * 最近一笔经核实确认「没发出」而结束（结果未知 → 账本确认没有）：表单说「Nothing was sent」、放行重试。
   * 下一笔发起或 `dismissNotSent` 后清除；不落盘。
   */
  readonly notSent: boolean;
  /** 已到账（或 HyperEVM 到账复查翻转）后用户确认（Done / Withdraw more）：结束本次 Flow。 */
  finish: () => void;
  /** 等到账超过结束阈值后用户放弃跟踪：结束本次 Flow，放回提现名额；阈值前调用无效。 */
  endTracking: () => void;
  /** 表单已展示过「没发出」的结论（关弹窗 / 换路线）：不再提示。 */
  dismissNotSent: () => void;
}

/**
 * 只读投影：当前账户的 Withdrawal Flow 视图，**不做**核实 / 到账检测。
 * 给与弹窗宿主并存的旁观者（角落 toast）用——检测由常驻的 `useWithdrawalFlow` 持有方负责，
 * 旁观者再挂一份检测只会让目标链 RPC / HL info 轮询翻倍。`slow` / `unverified` 同样按时间派生。
 */
export function useWithdrawalFlowView(
  masterAddress: Address | null | undefined,
): WithdrawalFlowView | null {
  return useWithdrawalFlowRead(masterAddress).view;
}

/** 两个公开 hook 共用的读取：store 键、持久态与派生视图（`slow` / `unverified` 随时钟派生）。 */
function useWithdrawalFlowRead(masterAddress: Address | null | undefined): {
  key: string | null;
  stored: WithdrawalFlow | undefined;
  view: WithdrawalFlowView | null;
} {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const key = masterAddress ? withdrawalFlowKey(currentNetwork, masterAddress) : null;
  const stored = useStoredWithdrawalFlow(key);
  const now = useFlowClock(stored);
  if (stored === undefined) return { key, stored, view: null };

  const hlTxHash =
    stored.stage === "processing" || stored.stage === "arrived" ? stored.ledgerHash : null;
  const targetTxHash = stored.stage === "arrived" ? stored.arrival.txHash : null;
  const view: WithdrawalFlowView = {
    phase: withdrawalFlowPhase(stored, now),
    unverifiedReason: withdrawalFlowUnverifiedReason(stored, now),
    arrivalEta: withdrawalFlowArrivalEta(stored.routeId),
    confirmingEta: withdrawalConfirmingEta(stored.routeId),
    amount: stored.amount,
    fee: withdrawalFlowFee(stored),
    arrivedAmount: stored.stage === "arrived" ? stored.arrival.amount : null,
    asset: stored.asset,
    targetNetwork: stored.targetNetwork,
    routeId: stored.routeId,
    destination: stored.destination,
    destinationExplorerUrl: withdrawalTargetAddressUrl(
      stored.targetNetwork,
      currentNetwork,
      stored.destination,
    ),
    signingStep: stored.stage === "signing" ? stored.signingStep : null,
    hlTxHash,
    hlTxUrl: hlTxHash === null ? null : network.getExplorerTxUrl(hlTxHash),
    targetTxHash,
    targetTxUrl:
      targetTxHash === null
        ? null
        : withdrawalTargetTxUrl(stored.targetNetwork, currentNetwork, targetTxHash),
    hlHistoryUrl: network.getExplorerAddressUrl(asAddress(stored.master)),
    canEndTracking: withdrawalFlowCanEndTracking(stored, now),
  };
  return { key, stored, view };
}

export function useWithdrawalFlow(
  masterAddress: Address | null | undefined,
): WithdrawalFlowControl {
  const { key, stored, view: flow } = useWithdrawalFlowRead(masterAddress);
  const notSent = useWithdrawalNotSent(key);
  const { ledger, withdrawalArrivals } = useFundsRuntime();

  const accepted = stored?.stage === "processing" || stored?.stage === "arrived" ? stored : null;
  useWithdrawalLedgerWatch(
    key,
    masterAddress,
    accepted !== null && accepted.routeId !== "legacy-bridge" && accepted.ledgerHash === null
      ? accepted.submittedAt
      : null,
    ledger,
  );
  const confirming = stored?.stage === "confirming" ? stored : null;
  useWithdrawalConfirmingWatch(
    key,
    masterAddress,
    confirming?.routeId ?? null,
    confirming?.submittedAt ?? null,
    ledger,
  );
  // 到账复查翻转（`heldArrival`）后不再轮询：结论已定，等用户自行核对后结束。
  const awaitingArrival =
    (stored?.stage === "processing" && stored.heldArrival === null) ||
    stored?.stage === "confirming"
      ? stored
      : null;
  useWithdrawalArrivalWatch(
    key,
    masterAddress,
    awaitingArrival === null ? null : asAddress(awaitingArrival.destination),
    awaitingArrival?.routeId ?? null,
    awaitingArrival?.submittedAt ?? null,
    withdrawalArrivals,
  );

  const finish = () => {
    if (key !== null) withdrawalFlowStore.getState().dispatch(key, { type: "finished" });
  };
  const endTracking = () => {
    if (key !== null) {
      withdrawalFlowStore.getState().dispatch(key, { type: "trackingEnded", nowMs: Date.now() });
    }
  };
  const dismissNotSent = () => {
    if (key !== null) withdrawalFlowStore.getState().dismissNotSent(key);
  };

  return { flow, notSent, finish, endTracking, dismissNotSent };
}

/**
 * `slow` / `unverified` / 可结束跟踪的派生时钟：只在跨过各阈值那一刻重渲染一次，不做逐秒 tick。
 * 每次重渲染后按新的 `now` 取下一个阈值，跨过一个再排下一个。
 */
function useFlowClock(flow: WithdrawalFlow | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const changeAt = flow === undefined ? null : withdrawalFlowNextChangeAt(flow, now);
  useEffect(() => {
    if (changeAt === null) return;
    // `now` 停在上次渲染：阈值可能已在真实时钟上过了，立即补一次重渲染。
    const delay = Math.max(0, changeAt - Date.now());
    // 计时器可能提前约 1 ms 触发：至少推到阈值本身，免得 `now` 停在阈值前、不再排下一次。
    const id = setTimeout(() => setNow(Math.max(Date.now(), changeAt)), delay);
    return () => clearTimeout(id);
  }, [changeAt]);
  return now;
}

/**
 * HL 交易 hash：只在 CCTP / HyperEVM Flow 还没记下 hash 时挂。条目在 HL 回包前后 1–2 s 才进账本，
 * 且 WS 可能静默断（FINDINGS §3、§5）：除订阅外每 3 s 补查一次，记下 hash 即随 Flow 推进撤掉；
 * 超过 `WITHDRAWAL_LEDGER_POLL_WINDOW_MS` 停止定时补查（hash 只用于回执链接，不值得无限轮询），
 * 只留 WS 与回前台 / 恢复联网时的补查。
 */
function useWithdrawalLedgerWatch(
  key: string | null,
  masterAddress: Address | null | undefined,
  acceptedAt: number | null,
  ledger: FundsLedgerSource,
): void {
  const applyEntries = (entries: readonly FundsLedgerEntry[]) => {
    if (key !== null) withdrawalFlowStore.getState().applyLedgerEntries(key, entries);
  };
  useFundsLedgerWatch({
    ledger,
    user: key === null ? null : masterAddress,
    startTime: acceptedAt === null ? null : acceptedAt - WITHDRAWAL_CLOCK_SKEW_MS,
    pollIntervalMs: (nowMs) =>
      acceptedAt !== null && nowMs - acceptedAt <= WITHDRAWAL_LEDGER_POLL_WINDOW_MS
        ? WITHDRAWAL_LEDGER_POLL_MS
        : null,
    onPush: applyEntries,
    onRead: applyEntries,
    label: "withdrawal",
  });
}

/**
 * 结果未知时的账本核实：只在 `confirming` 期间挂，刷新后照常恢复。
 * WS 推送只能证明已发出；「确认没发出」只认补查（完整读取），以请求发起时刻比对核实窗口。
 * 补查失败不改结论，照常下一轮——一直失败到窗口 + 宽限之后由派生的 `unverified` 给出人工核对指引。
 */
function useWithdrawalConfirmingWatch(
  key: string | null,
  masterAddress: Address | null | undefined,
  routeId: WithdrawalFlowRouteId | null,
  submittedAt: number | null,
  ledger: FundsLedgerSource,
): void {
  useFundsLedgerWatch({
    ledger,
    user: key === null || routeId === null ? null : masterAddress,
    startTime: submittedAt === null ? null : submittedAt - WITHDRAWAL_CLOCK_SKEW_MS,
    pollIntervalMs: () => (routeId === null ? null : WITHDRAWAL_CONFIRMING_POLL_MS[routeId]),
    onPush: (entries) => {
      if (key !== null) withdrawalFlowStore.getState().applyLedgerEntries(key, entries, null);
    },
    onRead: (entries, readStartedAt) => {
      if (key !== null) {
        withdrawalFlowStore.getState().applyLedgerEntries(key, entries, readStartedAt);
      }
    },
    label: "withdrawal confirmation",
  });
}

/**
 * 到账检测（外部系统：目标链 RPC）；只在 `processing` / `confirming` 期间轮询，首轮立即执行。
 * 盯的是本笔 Flow 的目的地址（ADR-0160），master 只用于 Legacy 按 `FinalizedWithdrawal.user` 过滤。
 */
function useWithdrawalArrivalWatch(
  key: string | null,
  masterAddress: Address | null | undefined,
  destination: Address | null,
  routeId: WithdrawalFlowRouteId | null,
  submittedAt: number | null,
  arrivals: WithdrawalArrivalSource,
): void {
  useEffect(() => {
    if (
      key === null ||
      !masterAddress ||
      destination === null ||
      routeId === null ||
      submittedAt === null
    ) {
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const poll = () => {
      if (inFlight) return;
      inFlight = true;
      arrivals
        .read({
          master: masterAddress,
          destination,
          routeId,
          sinceMs: submittedAt - WITHDRAWAL_CLOCK_SKEW_MS,
          submittedAt,
        })
        .then((records) => {
          if (!cancelled) withdrawalFlowStore.getState().applyArrivals(key, records);
        })
        // 单轮失败（RPC 抖动 / 限流）不阻断：下一轮照常重试，Flow 保持 processing。
        .catch((error: unknown) => {
          console.warn("[funds] withdrawal arrival read failed:", error);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    poll();
    const id = setInterval(poll, WITHDRAWAL_ARRIVAL_POLL_MS[routeId]);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [key, masterAddress, destination, routeId, submittedAt, arrivals]);
}
