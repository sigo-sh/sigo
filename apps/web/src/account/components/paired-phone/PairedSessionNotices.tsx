/**
 * 配对电脑的会话提示（ADR-0207 §5 §6）：
 * - 剩 7 天：提示在手机上续期（换一把新的设备 agent + 会话延 30 天，一次 Face ID，不重新扫码）。
 * - 手机把这台电脑登出 / 被新设备顶掉：实时通道推「会话已结束」，本机当场登出并提示（SIGLA-1705）。
 * - refresh token 重用被判被盗、会话已整体撤销：提示「为了账户安全已退出登录」（与 mobile 同口径，ADR-0249 §2）。
 */
import { useEffect, useEffectEvent } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { toast } from "@sigla/uikit/ui/sonner";
import { useUserSession } from "@sigla/users";

import { createPairedSessionWatch } from "@/platform/auth/paired-phone/pairedPhoneRuntime";
import { useDeviceSessionRecord } from "@/platform/auth/paired-phone/usePhoneSignPending";

import { RENEWAL_WINDOW_MS, useRenewPairedSession } from "./useRenewPairedSession";

const RENEWAL_TOAST_ID = "paired-session-renewal";

function RenewalNotice({
  sessionId,
  expiresAt,
}: {
  readonly sessionId: string;
  readonly expiresAt: number;
}) {
  const { i18n } = useLingui();
  const { canRenew, renew: renewNow } = useRenewPairedSession();

  // 点「Renew」时读最新的 auth（不进 effect 依赖：auth 每次快照都是新对象，进了依赖会反复关掉重弹）。
  const renew = useEffectEvent(() => renewNow());

  useEffect(() => {
    const show = () =>
      toast.warning(i18n._(msg`Renew this computer on your phone`), {
        id: RENEWAL_TOAST_ID,
        description: i18n._(
          msg({
            message: `This computer’s login ends ${ph({ date: i18n.date(new Date(expiresAt), { month: "short", day: "numeric" }) })}. Renew with one Face ID to keep trading here.`,
          }),
        ),
        duration: Number.POSITIVE_INFINITY,
        // 续期 = 换一把新 agent 再开一次交易：要账户已在 HL 上（Ready / NeedsApproval）。其余态只提示到期。
        action: canRenew ? { label: i18n._(msg`Renew`), onClick: () => renew() } : undefined,
      });
    const delay = expiresAt - RENEWAL_WINDOW_MS - Date.now();
    if (delay <= 0) {
      show();
      return () => toast.dismiss(RENEWAL_TOAST_ID);
    }
    // setTimeout 上限约 24.8 天，超过就不排（会话本身 30 天，进入窗口前页面早已重载过）。
    if (delay > 2 ** 31 - 1) return undefined;
    const timer = window.setTimeout(show, delay);
    return () => {
      window.clearTimeout(timer);
      toast.dismiss(RENEWAL_TOAST_ID);
    };
  }, [sessionId, expiresAt, canRenew, i18n]);

  return null;
}

function RemoteLogoutWatch({ sessionId }: { readonly sessionId: string }) {
  const { i18n } = useLingui();
  const loggedOut = useEffectEvent(() => {
    toast.info(i18n._(msg`Logged out from your phone`), {
      description: i18n._(msg`Scan the code with the Sigla App to log in again.`),
    });
  });

  // 外部系统同步：本机会话在就盯着 server 的实时通道；回到前台 / 重新联网时现查一次。
  useEffect(() => {
    const watch = createPairedSessionWatch(() => loggedOut());
    watch.start();
    const recheck = () => {
      if (document.visibilityState === "visible") watch.check();
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("online", recheck);
    return () => {
      watch.stop();
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [sessionId]);

  return null;
}

const COMPROMISED_TOAST_ID = "paired-session-compromised";

/** 本机设备会话已被清掉，提示挂在 users 会话的退出原因上（不随设备记录卸载）。 */
function CompromisedNotice() {
  const { i18n } = useLingui();
  const { signedOutReason, revision } = useUserSession();
  const compromised = signedOutReason === "compromised";

  // 外部系统同步：进入「判被盗退出」这一版会话时弹一次（按 id 去重，不自动弹登录、不自动签名）。
  useEffect(() => {
    if (!compromised) return;
    toast.warning(i18n._(msg`Logged out to keep your account safe`), {
      id: COMPROMISED_TOAST_ID,
      description: i18n._(msg`Scan the code with the Sigla App to log in again.`),
      duration: Number.POSITIVE_INFINITY,
    });
  }, [compromised, revision, i18n]);

  return null;
}

export function PairedSessionNotices() {
  const record = useDeviceSessionRecord();
  return (
    <>
      <CompromisedNotice />
      {record !== null && (
        <>
          <RenewalNotice sessionId={record.sessionId} expiresAt={record.expiresAt} />
          <RemoteLogoutWatch sessionId={record.sessionId} />
        </>
      )}
    </>
  );
}
