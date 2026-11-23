/**
 * Referral 三个写按钮的成品 `TradingWriteAction`（ADR-0108）：Enter Code / Create Code / Claim Rewards。
 *
 * 都是 HL L1 action、agent 钱包签（SDK `setReferrer` / `registerReferrer` / `claimRewards`），
 * 不是 user-signed EIP-712，所以与 staking 的三条写路径**不同构**，走同一个交易写门。
 * 壳只传领域输入（code / 读模型三态），门、pending、签名与写后回读都在这里闭合。
 */
import { useMemo } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  useTradingSigner,
  useTradingWriteAction,
  type TradingWriteAction,
  type WriteActionVerdict,
} from "@sigla/account";

import type { EnterCodeAvailability, ReferrerState } from "../../domain/Referral";
import { isSubmittableReferralCode } from "../../domain/referralCode";
import {
  ReferralCommandRepository,
  type ReferralCommandResult,
} from "../../infrastructure/ReferralCommandRepository";
import { useRefreshReferral } from "../hooks/useReferral";

/** 动作侧 blocker 闭集：`unavailable` = 读模型判定这个动作当前没有目标（已绑定 / 已建码 / 受限）。 */
export type ReferralWriteBlocker = "invalidCode" | "unavailable";

export type ReferralWriteAction = TradingWriteAction<ReferralCommandResult, ReferralWriteBlocker>;

const SIGNER_NOT_READY: ReferralCommandResult = {
  status: "error",
  error: "Trading signer not ready",
};

function useReferralCommand(operation: "enterCode" | "createCode" | "claimRewards"): {
  readonly isPending: boolean;
  readonly submit: (
    command: (repository: ReferralCommandRepository) => Promise<ReferralCommandResult>,
    afterSuccess?: () => Promise<void>,
  ) => Promise<ReferralCommandResult>;
} {
  const signer = useTradingSigner();
  const refreshReferral = useRefreshReferral();
  // repository 只随 signer 身份变（同 lending useLendingSupply，ADR-0131）。
  const repository = useMemo(
    () => (signer === undefined ? undefined : new ReferralCommandRepository(signer.exchange)),
    [signer],
  );

  const mutation = useMutation<
    ReferralCommandResult,
    Error,
    {
      readonly command: (repository: ReferralCommandRepository) => Promise<ReferralCommandResult>;
      readonly afterSuccess: (() => Promise<void>) | undefined;
    }
  >({
    mutationKey: ["referral", operation, signer?.accountAddress],
    mutationFn: async ({ command, afterSuccess }) => {
      if (repository === undefined) return SIGNER_NOT_READY;
      const result = await command(repository);
      if (result.status === "success") {
        // 写已落地；回读失败不该把成功翻成失败——staleTime:0 的概览会在下次挂载 / 聚焦时自愈。
        await Promise.allSettled([refreshReferral(), afterSuccess?.()]);
      }
      return result;
    },
  });

  return {
    isPending: mutation.isPending,
    submit: (command, afterSuccess) => mutation.mutateAsync({ command, afterSuccess }),
  };
}

function codeVerdict(input: {
  readonly code: string;
  readonly available: boolean;
  readonly run: () => Promise<ReferralCommandResult>;
}): WriteActionVerdict<ReferralCommandResult, ReferralWriteBlocker> {
  if (!input.available) return { canRun: false, reason: "unavailable", unavailable: true };
  if (!isSubmittableReferralCode(input.code)) return { canRun: false, reason: "invalidCode" };
  return { canRun: true, run: input.run };
}

/** Enter Code：仅 `enterable` 三态下可提交（`bound` / `volumeLocked` 弹窗只读、无输入框）。 */
export function useEnterCodeAction(input: {
  readonly code: string;
  readonly availability: EnterCodeAvailability;
}): ReferralWriteAction {
  const command = useReferralCommand("enterCode");
  return useTradingWriteAction({
    verdict: codeVerdict({
      code: input.code,
      available: input.availability.kind === "enterable",
      run: () => command.submit((repository) => repository.setReferrer(input.code)),
    }),
    isPending: command.isPending,
  });
}

/**
 * Create Code：仅 `needToCreateCode` 阶段可提交。`registerReferrer` **永久不可逆**，
 * 提交前的二次确认由壳用 `useRequiredWriteConfirmationAction` 包这个动作（无条件闸，不受下单确认偏好影响）。
 */
export function useCreateCodeAction(input: {
  readonly code: string;
  readonly state: ReferrerState | undefined;
}): ReferralWriteAction {
  const command = useReferralCommand("createCode");
  return useTradingWriteAction({
    verdict: codeVerdict({
      code: input.code,
      available: input.state?.stage === "needToCreateCode",
      run: () => command.submit((repository) => repository.registerReferrer(input.code)),
    }),
    isPending: command.isPending,
  });
}

/**
 * Claim Rewards：官方 Claimable=$0 时入口仍可点，Sigla 对齐——不在客户端预拦，HL 拒绝时由壳透传错误。
 * 奖励入 spot，成功后除 referral 概览外还要刷 spot 余额（`refreshSpotBalances` 由壳从 spot context 注入）。
 */
export function useClaimRewardsAction(input: {
  readonly refreshSpotBalances: () => Promise<void>;
}): ReferralWriteAction {
  const command = useReferralCommand("claimRewards");
  return useTradingWriteAction({
    verdict: {
      canRun: true,
      run: () =>
        command.submit((repository) => repository.claimRewards(), input.refreshSpotBalances),
    },
    isPending: command.isPending,
  });
}
