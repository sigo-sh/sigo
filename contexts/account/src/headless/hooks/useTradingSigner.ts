/**
 * useTradingSigner — 读 `TradingSignerRegistry` 里当前会话身份的那份 TradingSigner（ADR-0323 §4）。
 *
 * - agent 句柄取自各壳 auth adapter 注入的 `AccountContext`（ADR-0055）；账户地址取会话状态
 *   （`sessionAccountAddress`），**不取 `masterWallet`**——agent 代签只要知道替哪个账户签，关联桌面账户
 *   本机根本没有 master 签名器（ADR-0177，SIGLA-1487）
 * - **signer 身份按地址判等**：registry 按 (account, agent.address) 缓存一份——钱包引用抖动
 *   （地址未变换 wallet 对象）读到同一实例，所有调用点共用同一 ExchangeClient + nonce 源（TD-017 的根治面）。
 * - 网络与过期取自 platform runtime；网络是页面生命周期常量（ADR-0019，切网走整页 reload），
 *   registry 按 platform runtime 一份。
 * - 未连钱包 / provider 未就绪 / 构建失败 → undefined；构建失败由 registry 按退避自动重试（有上限），
 *   失败态经 `useTradingSignerStatus` 对 UI 可见。
 */
import { useEffect, useSyncExternalStore } from "react";

import { usePlatformRuntime, type PlatformRuntime } from "@sigla/runtime-registry";

import {
  tradingSignerKey,
  TradingSignerRegistry,
  type TradingSignerStatus,
} from "../../application/TradingSignerRegistry";
import { sessionAccountAddress } from "../../domain/onboarding";
import { createViemAgentWallet } from "../../infrastructure/viemAgentWallet";
import type { TradingSigner } from "../../TradingSigner";
import { useAccountContext } from "../providers/accountContext";

const registries = new WeakMap<PlatformRuntime, TradingSignerRegistry>();

/** 每 platform runtime 一份 registry；`/testing` 门经它预置测试 signer。 */
export function tradingSignerRegistryFor(platform: PlatformRuntime): TradingSignerRegistry {
  let registry = registries.get(platform);
  if (registry === undefined) {
    registry = new TradingSignerRegistry({
      network: platform.network,
      expiresAfter: platform.transactionExpiry.expiresAfter,
    });
    registries.set(platform, registry);
  }
  return registry;
}

function useSignerKey(): string | undefined {
  const { state, agentWallet } = useAccountContext();
  const accountAddress = sessionAccountAddress(state);
  const agentAddress = agentWallet?.address;
  return accountAddress && agentAddress
    ? tradingSignerKey(accountAddress, agentAddress)
    : undefined;
}

export function useTradingSigner(): TradingSigner | undefined {
  const platform = usePlatformRuntime();
  const registry = tradingSignerRegistryFor(platform);
  const { state, agentWallet, session } = useAccountContext();
  const accountAddress = sessionAccountAddress(state);
  const agentAddress = agentWallet?.address;
  const key = useSignerKey();

  useEffect(() => {
    if (!accountAddress || !agentWallet || !agentAddress) {
      // 无交易身份（登出 / 断开）：清掉旧 signer，同 agent 重登按新 provider 重建。
      registry.clear();
      return;
    }
    void registry.ensure({
      accountAddress,
      agentAddress,
      loadWallet: async () => {
        const provider = await agentWallet.getEthereumProvider();
        return createViemAgentWallet(provider, agentWallet.address, {
          chainId: platform.network.getChainId(),
          switchChain: (chainId) => agentWallet.switchChain(chainId),
        });
      },
      isCurrent: () => {
        const current = session?.getSnapshot();
        return (
          !current ||
          (current.state.kind === "Ready" &&
            sessionAccountAddress(current.state) === accountAddress &&
            current.agentWallet?.address === agentAddress)
        );
      },
    });
    // ensure 按身份 key 幂等：wallet 引用抖动重跑也只复用已有实例；构建失败的退避重试归 registry。
  }, [accountAddress, agentAddress, agentWallet, session, platform, registry]);

  return useSyncExternalStore(
    registry.subscribe,
    () => registry.get(key),
    () => registry.get(key),
  );
}

/**
 * 当前会话交易身份的 signer 构建状态：`idle`（无交易身份）/ `building` / `ready` /
 * `failed`（最近一次构建失败；自动重试用尽前会回到 `building`）。供 UI 区分「准备中」与「出错」。
 */
export function useTradingSignerStatus(): TradingSignerStatus {
  const registry = tradingSignerRegistryFor(usePlatformRuntime());
  const key = useSignerKey();
  return useSyncExternalStore(
    registry.subscribe,
    () => registry.status(key),
    () => registry.status(key),
  );
}
