import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { UserRejectedRequestError } from "viem";

import { toast } from "@sigla/uikit/ui/sonner";
import { PhoneSignRequestExpiredError } from "@sigla/users/shell";

import { useHyperliquidAuth, type HyperliquidAuthValue } from "@/platform/auth";
import { phoneSignRequester } from "@/platform/auth/paired-phone/pairedPhoneRuntime";

/** 会话剩这么久进入续期窗口（toast 与设备页续期条共用，ADR-0207 §5）。 */
export const RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 续期 = 让 AuthSession 换一把新 agent 再走一次「开启交易」：续期窗口内 agent 已不被选中（NeedsApproval），直接开；
 * agent 比会话活得久时（未入金登录、之后才开交易）先摘掉本机这把，同名重批会顶替链上旧的那把。
 */
async function renewPairedSession(auth: HyperliquidAuthValue): Promise<boolean> {
  const agent = auth.agentWallet;
  if (auth.state.kind === "Ready" && agent) await auth.invalidateAgent(agent.address);
  return auth.enableTrading();
}

/**
 * 在手机上续期本机登录（toast 的「Renew」与设备页的「Extend on phone」共用）。进度与结局由「在手机上确认」弹窗讲；
 * 这里只补弹窗讲不到的失败（手机已拒绝 / 已过期的不再重复提示）。
 */
export function useRenewPairedSession() {
  const { i18n } = useLingui();
  const auth = useHyperliquidAuth();
  const canRenew = auth.state.kind === "Ready" || auth.state.kind === "NeedsApproval";

  const renew = (): void => {
    const failed = (error?: unknown) => {
      // 手机拒绝 / 过期 / 本机取消由弹窗讲，不再叠一条 toast。
      if (
        error instanceof UserRejectedRequestError ||
        error instanceof PhoneSignRequestExpiredError
      )
        return;
      const outcome = phoneSignRequester.getSnapshot()?.status;
      if (outcome === "rejected" || outcome === "expired") return;
      toast.error(i18n._(msg`Renewal didn’t finish`));
    };
    renewPairedSession(auth).then((renewed) => {
      if (!renewed) failed();
    }, failed);
  };

  return { canRenew, renew };
}
