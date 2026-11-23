/**
 * usePredictionWithdrawal — 提现的**执行编排**：一次点击 → 申请地址 → 一次签名 → 上链 → 进度。
 *
 * 🔴 **地址不进本 hook 的任何状态**（ADR-0082 决策 6）：申请与转账关在 `executeWithdrawal` 的同一个
 * 函数作用域里；本 hook 只在**转账已经发起之后**把它记进在途记录，那时它已经是既成事实的追踪凭据，
 * 不再是「下次要用的目标」。⇒「改了链、钱按旧地址走」这类 bug 在构造上不存在。
 *
 * 🔴 **进度渲染期派生**（`deriveWithdrawalPhase`），状态本身住持久化的在途记录里
 * ⇒ **关掉弹窗再打开，进度还在**；卸载重挂也不重来。
 *
 * 🔴 **重试 = 重新走一遍**（重新申请地址），绝不复用上一次的——用户很可能正是改了目的地才重试的。
 *
 * ⚠️ **不过 Enable Trading 门**：提现与 trading approvals 无关（ADR-0082 决策 5）。
 *
 * 平台中立（headless）：零 JSX、零 viem（walletClient 的构造留壳，经 `createSession` 工厂注入——
 * 与 Enable Trading **共用同一个 seam**）。
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { executeWithdrawal } from "../../../application/executeWithdrawal";
import {
  deriveWithdrawalPhase,
  type WithdrawalPhase,
} from "../../../domain/calculators/funding/withdrawalProgress";
import type { PredictionAccount } from "../../../domain/entities/PredictionAccount";
import type {
  WithdrawalAddress,
  WithdrawalDestination,
} from "../../../domain/entities/WithdrawalAddress";
import { fetchWithdrawalStatus } from "../../../infrastructure/bridge/fetchWithdrawalStatus";
import type { PolymarketWalletSession } from "../../../infrastructure/secure-client/polymarketWalletSession";
import {
  useWithdrawalRecord,
  withdrawalTrackerStore,
  type WithdrawalRecord,
} from "../../stores/withdrawalTracker";

/** 官方建议 10–30s 轮询；取 12s（同充值侧）——桥的实测全程是数十秒级，慢了会错过整个过程。 */
const STATUS_POLL_MS = 12_000;

export interface UsePredictionWithdrawalInput {
  /** 出金账户（active）；`null` = 身份还没解析出来 ⇒ 不可提交。 */
  readonly account: PredictionAccount | null;
  /** 建一个钱包会话（壳闭包 over walletClient getter + active 地址）。**每次提交现起一个。** */
  readonly createSession: () => PolymarketWalletSession;
}

export interface PredictionWithdrawalRunner {
  readonly phase: WithdrawalPhase;
  /** 在途/已完成那笔的记录（金额 / 目的地 / txHash）；`undefined` = 没有。 */
  readonly record: WithdrawalRecord | undefined;
  readonly isSubmitting: boolean;
  /** 最近一次失败（下次提交或 `dismiss()` 时清）。 */
  readonly error: Error | null;
  /**
   * 提交一笔提现。返回是否成功；失败不抛（错误经 `error` 暴露，供原地重试）。
   *
   * ⚠️ **调用方须自行守住「不可重复点击」**——`isSubmitting` 为真时本函数直接返回 false，
   * 但按钮的 disabled 仍是壳的职责（一次手滑的双击不该变成两笔提现）。
   */
  readonly submit: (input: SubmitWithdrawalInput) => Promise<boolean>;
  /** 丢弃当前记录与错误（完成态的「知道了」/ 失败后重来）。 */
  readonly dismiss: () => void;
}

export interface SubmitWithdrawalInput {
  /** 提现额（human 单位 pUSD）。 */
  readonly amountPusd: BigNumber;
  /** 钱去哪。 */
  readonly destination: WithdrawalDestination;
  /** 目标币展示名——只进记录，供关窗重开后显示「提的是什么」。 */
  readonly symbol: string;
}

export function usePredictionWithdrawal({
  account,
  createSession,
}: UsePredictionWithdrawalInput): PredictionWithdrawalRunner {
  const record = useWithdrawalRecord(account?.address);
  // 错误留在组件状态里（不持久化）：一次失败的提交**没有留下任何在途资金**，
  // 把它带过刷新只会让用户看到一条与链上事实无关的红字。
  const [error, setError] = useState<Error | null>(null);

  const mutation = useMutation({
    mutationFn: async ({ amountPusd, destination, symbol }: SubmitWithdrawalInput) => {
      const owner = account;
      if (owner === null) throw new Error("Withdrawals require a resolved Polymarket account.");
      const store = withdrawalTrackerStore.getState();

      // 记录先立：**签名弹窗可能停在用户屏幕上任意久**，这期间关掉弹窗再打开必须还看得见进度。
      // 地址此刻还不知道（正是「地址不进状态」的直接后果）⇒ 先记目的地与金额，拿到 txHash 再补。
      store.start(owner.address, {
        address: "",
        chainId: destination.chainId,
        tokenAddress: destination.tokenAddress,
        symbol,
        recipient: destination.recipient,
        amountPusd: amountPusd.toFixed(),
        txHash: null,
        confirmedAtMs: null,
        startedAtMs: Date.now(),
      });

      const receipt = await executeWithdrawal({
        wallet: owner.wallet,
        destination,
        amountPusd,
        session: createSession(),
        onSubmitted: ({ txHash, address }) => {
          withdrawalTrackerStore.getState().markSubmitted(owner.address, txHash, address);
        },
      });

      withdrawalTrackerStore
        .getState()
        .markConfirmed(owner.address, receipt.txHash, receipt.address, Date.now());
      return receipt;
    },
  });

  /**
   * 桥进度：**只在钱确实上路之后才轮**（有回执 = 转账已确认）。签名前轮询是在问一个还不存在的
   * 地址的状态，纯浪费；而且那个地址此刻还没被创建出来（决策 6）。
   *
   * 🔴 **提现侧 `/status` 可信**——终点就是用户填的目的地。**别照搬充值侧「不信 `/status`」的结论**
   * （那边终点是 USDC.e，还差包装成 pUSD 那步）。见 CONTEXT.md §提现 vs 充值。
   */
  const isSettling = record !== undefined && record.confirmedAtMs !== null;
  const { data: legs } = useQuery({
    queryKey: ["prediction", "withdrawal-status", record?.address],
    enabled: isSettling && record.address !== "",
    queryFn: ({ signal }) =>
      fetchWithdrawalStatus((record?.address ?? "") as WithdrawalAddress, signal),
    // 官方建议 10–30s；取 12s（同充值侧）——桥的实测全程是数十秒级，慢了会错过整个过程。
    refetchInterval: STATUS_POLL_MS,
  });

  return {
    phase: deriveWithdrawalPhase({ record, error, legs }),
    record,
    isSubmitting: mutation.isPending,
    error,
    submit: async (input) => {
      if (mutation.isPending) return false;
      setError(null);
      try {
        await mutation.mutateAsync(input);
        return true;
      } catch (cause) {
        const failure = cause instanceof Error ? cause : new Error(String(cause));
        setError(failure);
        // 🔴 **失败即丢弃记录（除非钱已经上路）**：一笔没发出去的提现不该在屏幕上留下任何
        // 看起来能用的东西——尤其是那个已经作废的提现地址。已拿到 txHash 的则保留，
        // 用户需要那串哈希去链上核对钱到底走没走。
        const owner = account?.address;
        const inFlight =
          owner === undefined
            ? undefined
            : withdrawalTrackerStore.getState().records[owner.toLowerCase()];
        if (owner !== undefined && inFlight?.txHash === null) {
          withdrawalTrackerStore.getState().clear(owner);
        }
        return false;
      }
    },
    dismiss: () => {
      setError(null);
      mutation.reset();
      if (account !== null) withdrawalTrackerStore.getState().clear(account.address);
    },
  };
}
