import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { toast } from "@sigla/uikit/ui/sonner";

import type { PairedLogoutResult } from "@/platform/auth/paired-phone/pairedLogout";
import { PairedLogoutIncompleteError } from "@/platform/auth/paired-phone/pairedLogoutError";

const LOCAL_NOT_CLEARED = msg`Your login couldn’t be removed from this browser. Log out again before you leave this computer.`;
const SESSION_NOT_ENDED = msg`Sigla couldn’t end this login on the server. It expires on its own; you can also log it out from your phone.`;
const TRADING_KEY = {
  none: null,
  pending: msg`Trading access for this computer is waiting to be revoked. Approve it on your phone, or later open Account → Devices on your phone.`,
  unrequested: msg`Sigla couldn’t reach your phone to turn off trading for this computer. On your phone, open Account → Devices and log this computer out.`,
} satisfies Record<PairedLogoutResult["tradingKey"], ReturnType<typeof msg> | null>;

/**
 * 退出的结果反馈（ADR-0207 §6，SIGLA-1710）：本机清理、server 会话、交易授权撤销三项分别说清。撤销请求送到手机也只说
 * 「本机已退出、交易授权待撤销」——链上失效要手机签名后才确认，设备是否已移除在手机「设备」里看（SIGLA-1026）。
 */
export function usePairedLogoutFeedback(): (error: unknown) => void {
  const { i18n } = useLingui();
  return (error) => {
    if (!(error instanceof PairedLogoutIncompleteError)) throw error;
    const { localCleared, sessionEnded, tradingKey } = error.result;
    const description = [
      localCleared ? null : LOCAL_NOT_CLEARED,
      TRADING_KEY[tradingKey],
      sessionEnded ? null : SESSION_NOT_ENDED,
    ]
      .flatMap((detail) => (detail === null ? [] : [i18n._(detail)]))
      .join(" ");
    if (localCleared) toast.warning(i18n._(msg`Logged out on this computer`), { description });
    else toast.error(i18n._(msg`Couldn’t finish logging out on this computer`), { description });
  };
}
