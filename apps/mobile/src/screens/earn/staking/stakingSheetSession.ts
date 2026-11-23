// Explore › Staking 写动作 sheet 的共用 hook（SIGLA-1054）——Transfer / Stake / Unstake 三个 sheet 同一套：
// 会话绑定（换号即关）、写后回读、错误摘要。共用视觉件见 `StakingSheetParts.tsx`。
//
// 签名：三个动作都是 master user-signed EIP-712（`cDeposit` / `cWithdraw` / `tokenDelegate`），不经 Enable
// Trading 门、不注入 builder fee（ADR-0107 D2，同 web StakingPage）。可写判据只有一条——master 钱包在场且
// 就是发起地址。
import { useLingui } from "@lingui/react/macro";

import { useAccountContext } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";
import { useRefreshStakingOverview } from "@sigla/staking";

import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { describeSigningPolicyRejection } from "../../../platform/auth/signingPolicyRejection";

function sameAddress(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

/**
 * sheet 会话：打开时绑定发起地址。持有者（Staking 子 tab）按地址重挂，换号 / 登出即随之收起；`stale` 是兜底——
 * 地址对不上就不渲染表单，绝不用另一个账户的 master 钱包签（同 Vault `VaultTransferSheet` / Earn `EarnActionSheet`）。
 * `walletReady` = master 钱包已就绪且就是发起地址（冷启后 master 句柄晚于地址到）。
 */
export function useStakingSheetSession(address: Address): {
  readonly stale: boolean;
  readonly walletReady: boolean;
} {
  const currentAddress = useAuthedAddress();
  const { masterWallet } = useAccountContext();
  const stale = !sameAddress(currentAddress, address);
  return {
    stale,
    walletReady: masterWallet !== null && sameAddress(masterWallet.address, address),
  };
}

/**
 * 写后回读：staking 用户态概览 + spot 账户（Transfer 动 spot HYPE；Stake / Unstake 不动，但同 web 一并刷）。
 *
 * ⚠️ 回读失败吞掉：写已落地，一次 429 的回读失败不该把成功渲染成失败（同 web `refresh()`）；WS 帧或下一轮
 * HTTP 兜底会补上。在 `run` 里 await 它，是为了 sheet 关上时背后的页头卡已是新值。
 */
export function useRefreshStakingAccount(address: Address): () => Promise<void> {
  const refreshStakingOverview = useRefreshStakingOverview();
  const refreshSpotAccount = useRefreshSpotAccount(address);
  return async () => {
    try {
      await Promise.all([refreshStakingOverview(), refreshSpotAccount()]);
    } catch {
      // 回读失败不改变写的既成事实。
    }
  };
}

/** 失败摘要：拒签单列，其余给稳定文案（技术原因交给 `SubmitFeedbackNotice` 的 allowlist）。 */
export function useStakingWriteErrorMessage(): (error: unknown) => string {
  const { i18n, t } = useLingui();
  return (error) =>
    describeSigningPolicyRejection(i18n, error) ??
    (classifyWalletError(error) === "userRejected"
      ? t`Signature request was rejected.`
      : t`Staking action failed. Please try again.`);
}
