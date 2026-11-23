import { useEffect, useState, type ReactNode } from "react";

import {
  AccountSessionProvider,
  useAuthSession,
  type AgentSource,
  type SessionWallet,
} from "@sigla/account";
import { createAuthSession } from "@sigla/account/shell";

import { platformRuntime } from "@/boot/platformRuntime";
import { webUserSession } from "@/platform/users/webUserSession";
import { getDevAgentSource, getDevMasterSource } from "@/platform/wallet/devWalletSources";

import { useOpenLoginDialog } from "../loginDialogStore";
import type { HyperliquidAuthValue } from "../types";
import { WebAuthSessionProvider } from "./WebAuthSessionProvider";

// 构建期常量使生产 bundle 能整段移除 DEV wallet implementation；引用模块级恒稳，避免输入抖动。
const devMasterWallet = import.meta.env.DEV ? getDevMasterSource() : null;
const devAgentSource = import.meta.env.DEV ? getDevAgentSource() : null;

/**
 * DEV_AUTO_AUTH（ADR-0207 §7）：dev master 是本机私钥（custody `local`），直接签 approveAgent，不经手机。
 * 只进 DEV 构建；`scripts/prod-dev-string-probe.mjs` 兜底。
 */
function useDevAutoAuthSession(
  master: SessionWallet,
  agentSource: AgentSource,
): HyperliquidAuthValue {
  const [session] = useState(() => createAuthSession(platformRuntime.network, { agentSource }));
  const openLogin = useOpenLoginDialog();
  useEffect(() => {
    session.setInputs({
      providerReady: true,
      authenticated: true,
      masterWallet: master,
    });
  }, [session, master]);
  const snapshot = useAuthSession(session);
  // 一并退出 users 会话（SIGLA-1840）：吊销 server 会话并清设备存储；本页不再自动登录，刷新重建。
  const logout = async () => {
    session.disconnect();
    await webUserSession.session.signOut();
  };
  return {
    session,
    state: snapshot.state,
    masterWallet: snapshot.masterWallet,
    agentWallet: snapshot.agentWallet,
    refreshError: snapshot.refreshError,
    enable: snapshot.enable,
    builderFee: snapshot.builderFee,
    logout,
    canClearLocalAgent: false,
    disconnectAndClearLocalAgent: logout,
    refresh: session.refresh,
    invalidateAgent: session.invalidateAgent,
    enableTrading: session.enableTrading,
    cancelEnableTrading: session.cancelEnableTrading,
    approveBuilderFee: session.approveBuilderFee,
    revokeBuilderFee: session.revokeBuilderFee,
    nextMasterNonce: session.nextMasterNonce,
    connect: openLogin,
  };
}

function DevAutoAuthSessionProvider({
  master,
  agentSource,
  children,
}: {
  readonly master: SessionWallet;
  readonly agentSource: AgentSource;
  readonly children: ReactNode;
}) {
  const value = useDevAutoAuthSession(master, agentSource);
  return <AccountSessionProvider value={value}>{children}</AccountSessionProvider>;
}

/** DEV-only adapter；production interface 不接收 master / agent override。 */
export function DevWebAuthSessionProvider({ children }: { readonly children: ReactNode }) {
  if (devMasterWallet && devAgentSource)
    return (
      <DevAutoAuthSessionProvider master={devMasterWallet} agentSource={devAgentSource}>
        {children}
      </DevAutoAuthSessionProvider>
    );
  return <WebAuthSessionProvider>{children}</WebAuthSessionProvider>;
}
