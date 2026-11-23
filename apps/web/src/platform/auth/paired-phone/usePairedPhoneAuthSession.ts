import { useEffect, useState } from "react";

import { useAuthSession, type AgentSource } from "@sigla/account";
import {
  createAuthSession,
  createDeviceAgentSourceWith,
  DEFAULT_AGENT_NAME,
} from "@sigla/account/shell";
import { DEVICE_AGENT_VALIDITY_MS } from "@sigla/users/shell";

import { platformRuntime } from "@/boot/platformRuntime";
import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

import { useOpenLoginDialog } from "../loginDialogStore";
import type { HyperliquidAuthValue } from "../types";
import { deviceSessions } from "./deviceSessions";
import { useDeviceSessionState } from "./deviceSessionStore";
import { pairedLogoutComplete } from "./pairedLogout";
import { PairedLogoutIncompleteError } from "./pairedLogoutError";
import { logoutPairedDevice, phoneMasterWalletFor } from "./pairedPhoneRuntime";

/**
 * 配对手机腿的 AuthSession 输入适配（ADR-0207 §1）：master = 配对手机（custody `phone`），agent = 本会话的设备 agent。
 * AuthSession 本身不改——onboarding、开启交易、续期都照旧走它；master 签名经手机待签请求完成。
 */
export function usePairedPhoneAuthSession(): HyperliquidAuthValue {
  const [session] = useState(() =>
    createAuthSession(platformRuntime.network, {
      agentName: () => deviceSessions.current()?.agentName ?? DEFAULT_AGENT_NAME,
      agentValidityMs: DEVICE_AGENT_VALIDITY_MS,
    }),
  );
  const openLogin = useOpenLoginDialog();
  useEffect(() => {
    void deviceSessions.load();
  }, []);
  const device = useDeviceSessionState(deviceSessions);
  const record = device.status === "ready" ? device.record : null;
  const sessionId = record?.sessionId ?? null;
  const walletAddress = record?.walletAddress ?? null;
  const [loaded, setLoaded] = useState<{
    readonly sessionId: string;
    readonly source: AgentSource;
  } | null>(null);
  const [agentKeyError, setAgentKeyError] = useState<Error | null>(null);

  // agent 槽位按设备会话读（异步：壳持久层——web IndexedDB / 桌面 safeStorage 金库）；会话换了旧源立即作废。
  useEffect(() => {
    if (sessionId === null || walletAddress === null) return undefined;
    let cancelled = false;
    createDeviceAgentSourceWith({
      storage: shellAdapter().agentKeyStorage,
      network: platformRuntime.network.getCurrentNetwork(),
      sessionId,
      masterAddress: phoneMasterWalletFor(walletAddress).address,
      chainId: platformRuntime.network.getChainId(),
    }).then(
      (source) => {
        if (cancelled) return;
        setAgentKeyError(null);
        setLoaded({ sessionId, source });
      },
      (error: unknown) => {
        if (!cancelled) setAgentKeyError(error instanceof Error ? error : new Error(String(error)));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sessionId, walletAddress]);
  const agentSource = loaded !== null && loaded.sessionId === sessionId ? loaded.source : null;
  useEffect(() => session.setAgentSource(agentSource), [session, agentSource]);

  useEffect(() => {
    if (walletAddress === null) {
      session.setInputs({
        // 会话还在从 IndexedDB 读 ⇒ Initializing（不闪「Log in」）；读完没有 ⇒ SignedOut。
        providerReady: device.status === "ready",
        authenticated: false,
        masterWallet: null,
      });
      return;
    }
    session.setInputs({
      providerReady: agentSource !== null,
      authenticated: true,
      masterWallet: phoneMasterWalletFor(walletAddress),
    });
  }, [session, device.status, walletAddress, agentSource]);

  const snapshot = useAuthSession(session);
  const logout = async () => {
    session.disconnect();
    const result = await logoutPairedDevice();
    if (!pairedLogoutComplete(result)) throw new PairedLogoutIncompleteError(result);
  };

  return {
    session,
    state: snapshot.state,
    masterWallet: snapshot.masterWallet,
    agentWallet: snapshot.agentWallet,
    refreshError: agentKeyError ?? snapshot.refreshError,
    enable: snapshot.enable,
    builderFee: snapshot.builderFee,
    logout,
    // 设备 agent 随会话走：清本机 key 就是退出。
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
