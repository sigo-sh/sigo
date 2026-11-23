import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import {
  AccountSessionProvider,
  useAuthSession,
  type AccountContextValue,
  type AgentSource,
} from "@sigla/account";
import {
  canHoldAgent,
  canSignMaster,
  createAuthSession,
  createMasterSignerProvider,
  createVaultAgentSourceWith,
  createVaultMasterWallet,
  MOBILE_AGENT_NAME,
} from "@sigla/account/shell";
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import { platformRuntime } from "../../boot/platformRuntime";
import { agentKeyIndex, keyVault, vaultTransactionGateway } from "../key-vault/keyVault";
import {
  accountSwitcher,
  registerSessionInvalidator,
  useAccountSwitchState,
} from "./accountSwitch";
import { activeAccountStore } from "./activeAccountStore";
import { selectAuthGateBranch } from "./authGateBranch";
import { purgeLegacyAgentKeys } from "./legacyAgentKeys";
import { useReadIdentity } from "./readIdentityContext";
import { signingAccount } from "./signingAccount";
import { useSavedAccounts } from "./useActiveSavedAccount";

const noop = () => undefined;

const LOCAL_WALLET_LABEL = "Sigla wallet";

/**
 * mobile auth adapter（ADR-0177 / ADR-0182）：一个 AuthSession，按活跃账户的来源装配——
 * master 经 `MasterSignerProvider`（只有本地钱包有：金库确认档，每签走原生确认面 + 原子批签，SIGLA-1504），
 * agent 一律是金库静默档里那把 `sigla-mobile`（每 (master, network, 设备) 一把）。
 */
export function MobileAccountProvider({ children }: { children: ReactNode }) {
  const identity = useReadIdentity();
  const savedAccounts = useSavedAccounts();
  const [session] = useState(() =>
    createAuthSession(platformRuntime.network, { agentName: MOBILE_AGENT_NAME }),
  );
  // 账户切换命令作废旧账户会话的口（在途连签作废、Ready 撤回），命令本身是唯一编排点（ADR-0173 决策 5）。
  useEffect(() => registerSessionInvalidator(session.disconnect), [session]);
  // 退役的明文 agent key（expo-secure-store）冷启扫一遍：链上那把旧 agent 到期前仍能下单（见 legacyAgentKeys）。
  useEffect(() => {
    const masters = activeAccountStore.accounts().accounts.map((account) => account.address);
    purgeLegacyAgentKeys(masters).catch(() => undefined);
  }, []);
  // 切换中新身份未定：会话保持作废，不让旧账户的签名身份重新喂回签名栈。
  const switching = useAccountSwitchState().phase === "switching";

  // 🔒 签名栈只吃确认过的身份（ADR-0141 决策 4）：`signingAccount` 只认 live 身份。
  const account = useMemo(() => signingAccount(identity, savedAccounts), [identity, savedAccounts]);
  // 读身份确已落「未登录」（guest）：无账户时 AuthSession 就绪与否只看这一条。
  const signedOut = selectAuthGateBranch(identity).kind === "guest";

  // 金库 master 句柄按活跃账户地址备好（惰性句柄，不读金库）；该不该用只由 `createMasterSignerProvider`
  // 按来源分派一次，这里不再按来源判别。
  const accountAddress = account?.address;
  const localMaster = useMemo(
    () =>
      accountAddress === undefined
        ? null
        : createVaultMasterWallet(keyVault, accountAddress, {
            label: LOCAL_WALLET_LABEL,
            chainId: platformRuntime.network.getChainId(),
            transactions: vaultTransactionGateway,
          }),
    [accountAddress],
  );
  // 来源 → master 签名器的唯一分派点（地址不符 ⇒ null，绝不拿别的 master 签）。
  const masterSigners = useMemo(
    () => createMasterSignerProvider({ local: () => localMaster }),
    [localMaster],
  );
  const master = account === null ? null : masterSigners.masterFor(account);

  // agent = 金库静默档（所有可持 agent 的来源同一轨）。槽位读失败（金库 / KV 不可用）进可见错误态，`refresh` 重试。
  const agentMaster: Address | null =
    account !== null && canHoldAgent(account.source) ? normalizeAddress(account.address) : null;
  const [loadedAgentSource, setLoadedAgentSource] = useState<{
    readonly master: Address;
    readonly source: AgentSource;
  } | null>(null);
  const [agentKeyError, setAgentKeyError] = useState<Error | null>(null);
  const [agentKeyAttempt, setAgentKeyAttempt] = useState(0);
  useEffect(() => {
    if (agentMaster === null) return;
    let cancelled = false;
    createVaultAgentSourceWith({
      keyVault,
      index: agentKeyIndex,
      network: platformRuntime.network.getCurrentNetwork(),
      masterAddress: agentMaster,
      chainId: platformRuntime.network.getChainId(),
    }).then(
      (agentSource) => {
        if (cancelled) return;
        setAgentKeyError(null);
        setLoadedAgentSource({ master: agentMaster, source: agentSource });
      },
      (error: unknown) => {
        if (!cancelled) setAgentKeyError(error instanceof Error ? error : new Error(String(error)));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentMaster, agentKeyAttempt]);
  const agentSource =
    loadedAgentSource !== null && loadedAgentSource.master === agentMaster
      ? loadedAgentSource.source
      : null;
  useEffect(() => session.setAgentSource(agentSource), [session, agentSource]);

  useEffect(() => {
    if (switching || account === null) {
      session.setInputs({
        // 切换中身份未定 ⇒ 不就绪；身份确已未登录 ⇒ 就绪、落 SignedOut；其余（身份未定）⇒ Initializing。
        providerReady: !switching && signedOut,
        authenticated: false,
        masterWallet: null,
      });
      return;
    }
    // 该有的签名身份都到位才算就绪：能签 master 的等 master 句柄、能持 agent 的等槽位读完。
    const masterReady = !canSignMaster(account.source) || master !== null;
    const agentReady = !canHoldAgent(account.source) || agentSource !== null;
    session.setInputs({
      providerReady: masterReady && agentReady,
      authenticated: true,
      masterWallet: master,
    });
  }, [session, switching, signedOut, account, master, agentSource]);

  const snapshot = useAuthSession(session);
  const canClearLocalAgent = account !== null && canHoldAgent(account.source);
  // mobile「登出」= 从本设备移除活跃账户（ADR-0173 决策 6）：移出列表、结束其会话腿、删本机 agent key、
  // 落到最近使用的另一个账户——全部由账户切换命令编排（`remove`），这里只指明是哪一个。
  const logout = useCallback(async () => {
    const { activeAddress } = activeAccountStore.accounts();
    if (activeAddress === undefined) return;
    await accountSwitcher.remove(activeAddress);
  }, []);

  const value = useMemo<AccountContextValue>(
    () => ({
      session,
      state: snapshot.state,
      masterWallet: snapshot.masterWallet,
      agentWallet: snapshot.agentWallet,
      refreshError: agentKeyError ?? snapshot.refreshError,
      enable: snapshot.enable,
      builderFee: snapshot.builderFee,
      logout,
      canClearLocalAgent,
      disconnectAndClearLocalAgent: logout,
      refresh: async () => {
        // 槽位读失败时「重试」= 重新读金库与索引；否则照旧复核链上状态。
        if (agentKeyError !== null) {
          setAgentKeyError(null);
          setAgentKeyAttempt((attempt) => attempt + 1);
          return;
        }
        await session.refresh();
      },
      invalidateAgent: session.invalidateAgent,
      enableTrading: session.enableTrading,
      cancelEnableTrading: session.cancelEnableTrading,
      approveBuilderFee: session.approveBuilderFee,
      revokeBuilderFee: session.revokeBuilderFee,
      nextMasterNonce: session.nextMasterNonce,
      // 没有外部钱包可连（ADR-0182）：添加账户只经账户切换命令。
      connect: noop,
    }),
    [snapshot, logout, session, agentKeyError, canClearLocalAgent],
  );

  return <AccountSessionProvider value={value}>{children}</AccountSessionProvider>;
}
