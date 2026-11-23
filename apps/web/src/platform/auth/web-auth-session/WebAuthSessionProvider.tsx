import type { ReactNode } from "react";

import { AccountSessionProvider } from "@sigla/account";

import { usePairedPhoneAuthSession } from "../paired-phone/usePairedPhoneAuthSession";

/**
 * Web 登录的唯一生产 interface：配对手机腿（ADR-0207）——master 是扫码配对的手机，agent 是本会话的设备 agent。
 * AuthSession 照旧拥有 onboarding、签名编排与 SessionState。
 */
export function WebAuthSessionProvider({ children }: { readonly children: ReactNode }) {
  const value = usePairedPhoneAuthSession();
  return <AccountSessionProvider value={value}>{children}</AccountSessionProvider>;
}
