/**
 * useDepositStatus — 充值进度：`/status` 作过程展示 + **链上 pUSD 余额作唯一到账判据**。
 *
 * 🔴 **`/status` 的 COMPLETED 不代表 pUSD 到账**（B 档真钱实测：它的腿终点是 **USDC.e**，
 * 包装成 pUSD 那步不在里头，findings §9.5）⇒ 只靠它判定**会在包装步失败时误报成功**。
 * 判据在 `deriveDepositProgress`（纯函数，`.test.ts` 钉死）。
 *
 * **不自建轮询**：`credited` 是**渲染时派生**的值（余额 vs 基线），不是某个 effect 里 set 出来的
 * 状态——照 `contexts/funds` 早先的 equity 基线到账判据（ADR-0155 前）。余额本身由调用方注入
 * （`usePusdBalance({ refetch: true })`），本 hook 只轮 `/status`（官方建议 10–30s）。
 *
 * **基线持久化**（`depositBaseline` store）⇒ **导航离开后仍持续追踪**（PRD user story 20）——
 * 不必守着一个页面。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { safeBN, type Address } from "@sigla/shared-kernel";

import {
  deriveDepositProgress,
  recentLegs,
  type DepositProgress,
} from "../../../domain/calculators/funding/depositProgress";
import type { BridgeAddress } from "../../../domain/entities/BridgeAddress";
import { fetchDepositStatus } from "../../../infrastructure/bridge/fetchDepositStatus";
import { depositBaselineStore, useDepositBaseline } from "../../stores/depositBaseline";

/** 官方建议 10–30s 轮询；取 12s——B 档实测跨链全程 < 30 秒，慢了会错过整个过程。 */
const STATUS_POLL_MS = 12_000;

export interface UseDepositStatusInput {
  /** 🔴 **bridge 地址**（不是账户地址）——类型上已写死。`undefined` = 还没拿到 ⇒ 不发请求。 */
  readonly bridgeAddress: BridgeAddress | undefined;
  /** 收款账户地址（基线按它分键）。 */
  readonly account: Address | undefined;
  /** 当前链上 pUSD 余额（由调用方注入——**不在本 hook 里自建余额轮询**）。 */
  readonly pusdBalance: BigNumber | undefined;
}

export interface UseDepositStatusResult extends DepositProgress {
  /** 用户确认「我知道了」——撤销基线，为下一笔充值让路。 */
  readonly acknowledge: () => void;
}

export function useDepositStatus({
  bridgeAddress,
  account,
  pusdBalance,
}: UseDepositStatusInput): UseDepositStatusResult {
  const { data: legs } = useQuery({
    queryKey: ["prediction", "deposit-status", bridgeAddress],
    enabled: bridgeAddress !== undefined,
    queryFn: ({ signal }) => fetchDepositStatus(bridgeAddress as BridgeAddress, signal),
    refetchInterval: STATUS_POLL_MS,
  });

  const baseline = useDepositBaseline(account);

  // 武装基线：外部系统（localStorage + 时钟）的同步，属 useEffect 的正当用途。
  // `arm` 自带「已武装则不覆盖」的幂等守卫 —— 否则每次余额刷新都重记基线，余额永远等于基线，
  // 到账**永远不会被判定**（这类实现最经典的 bug）。
  useEffect(() => {
    if (account === undefined || pusdBalance === undefined) return;
    depositBaselineStore.getState().arm(account, pusdBalance.toFixed(), Date.now());
  }, [account, pusdBalance]);

  // credited 在此**派生**，不是 state。
  const progress = deriveDepositProgress({
    legs: baseline === undefined ? [] : recentLegs(legs ?? [], baseline.sinceMs),
    pusdBalance,
    baselinePusd: baseline === undefined ? undefined : safeBN(baseline.pusd),
  });

  return {
    ...progress,
    acknowledge: () => {
      if (account !== undefined) depositBaselineStore.getState().disarm(account);
    },
  };
}
