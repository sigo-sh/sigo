// @vitest-environment jsdom
/**
 * useTradingSigner 稳定性测试 —— signer 身份按地址判等（Wave 2 / TD-017 根治面）。
 *
 * 守的不变量：
 * 1. 壳层引用抖动（地址未变、换 wallet 对象）**不重建 signer**——否则下游
 *    useExchangeRepo([signer]) 级联重建 ExchangeClient + OrderSession，in-flight cloid 丢失。
 * 2. 签名身份（master/agent 地址）真变 → 重建。
 * 3. 断开（wallet 置空）→ undefined。
 */
import type { ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { SessionState } from "../../domain/onboarding";
import { useTradingSigner, useTradingSignerStatus } from "./useTradingSigner";

interface FakeWallet {
  address: string;
  getEthereumProvider?: () => Promise<unknown>;
  switchChain?: (chainId: number) => Promise<void>;
}

const auth = {
  masterWallet: null as FakeWallet | null,
  agentWallet: null as FakeWallet | null,
  /** 显式会话状态；缺省按 masterWallet 推（有 master ⇒ Ready 于其地址）。 */
  state: undefined as SessionState | undefined,
};

function sessionState(): SessionState {
  if (auth.state) return auth.state;
  return auth.masterWallet
    ? {
        kind: "Ready",
        masterAddress: auth.masterWallet.address as Address,
        agentAddress: (auth.agentWallet?.address ?? auth.masterWallet.address) as Address,
        builderFeeApprovedTenthsOfBp: 50,
      }
    : { kind: "SignedOut" };
}

vi.mock("../providers/accountContext", () => ({
  useAccountContext: () => ({ ...auth, state: sessionState() }),
}));

const MASTER = "0x1111111111111111111111111111111111111111";
const AGENT = "0x2222222222222222222222222222222222222222";
const AGENT_2 = "0x3333333333333333333333333333333333333333";

function makeAgent(address: string): FakeWallet {
  return {
    address,
    // EIP-1193 最小桩；viem custom transport 仅在签名时才真正 request
    getEthereumProvider: () => Promise.resolve({ request: vi.fn() }),
    switchChain: vi.fn(async () => undefined),
  };
}

/** 每个用例一份 platform runtime ⇒ 一份 registry（用例间不串缓存）。 */
function renderSigner() {
  const platform = createTestPlatformRuntime();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
      {children}
    </RuntimeRegistryProvider>
  );
  return renderHook(() => useTradingSigner(), { wrapper });
}

describe("useTradingSigner（signer 身份按地址判等）", () => {
  it("引用抖动（同地址换对象）保留旧 signer；地址变化才重建", async () => {
    auth.masterWallet = { address: MASTER };
    auth.agentWallet = makeAgent(AGENT);
    const { result, rerender } = renderSigner();

    await waitFor(() => expect(result.current).toBeDefined());
    const first = result.current;
    expect(first?.accountAddress).toBe(MASTER);

    // 壳层重发 wallet 对象（地址未变）→ signer 引用不变
    auth.masterWallet = { address: MASTER };
    auth.agentWallet = makeAgent(AGENT);
    rerender();
    await Promise.resolve();
    expect(result.current).toBe(first);

    // agent 地址真变 → 重建
    auth.agentWallet = makeAgent(AGENT_2);
    rerender();
    await waitFor(() => expect(result.current).not.toBe(first));
    expect(result.current?.accountAddress).toBe(MASTER);
  });

  it("同一身份的多个调用点拿到同一实例（registry 单点）", async () => {
    auth.masterWallet = { address: MASTER };
    auth.agentWallet = makeAgent(AGENT);
    const platform = createTestPlatformRuntime();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        {children}
      </RuntimeRegistryProvider>
    );
    const { result } = renderHook(() => [useTradingSigner(), useTradingSigner()] as const, {
      wrapper,
    });
    await waitFor(() => expect(result.current[0]).toBeDefined());
    expect(result.current[1]).toBe(result.current[0]);
  });

  it("断开（wallet 置空）→ undefined；重连同地址 → 重新构建", async () => {
    auth.masterWallet = { address: MASTER };
    auth.agentWallet = makeAgent(AGENT);
    const { result, rerender } = renderSigner();
    await waitFor(() => expect(result.current).toBeDefined());

    auth.masterWallet = null;
    auth.agentWallet = null;
    rerender();
    await waitFor(() => expect(result.current).toBeUndefined());

    auth.masterWallet = { address: MASTER };
    auth.agentWallet = makeAgent(AGENT);
    rerender();
    await waitFor(() => expect(result.current).toBeDefined());
  });

  it("未连钱包时为 undefined", () => {
    auth.masterWallet = null;
    auth.agentWallet = null;
    const { result } = renderSigner();
    expect(result.current).toBeUndefined();
  });

  it("provider 构建失败收敛为 signer 缺位，不产生未处理 rejection", async () => {
    auth.masterWallet = { address: MASTER };
    auth.agentWallet = {
      address: AGENT,
      getEthereumProvider: () => Promise.reject(new Error("provider unavailable")),
      switchChain: vi.fn(async () => undefined),
    };

    const { result } = renderSigner();
    await waitFor(() => expect(result.current).toBeUndefined());
  });
  it("首次取 provider 失败 ⇒ 状态 failed 并按退避自动重试，第二次成功拿到 signer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      auth.masterWallet = { address: MASTER };
      const getEthereumProvider = vi
        .fn<() => Promise<unknown>>()
        .mockRejectedValueOnce(new Error("provider unavailable"))
        .mockResolvedValue({ request: vi.fn() });
      auth.agentWallet = {
        address: AGENT,
        getEthereumProvider,
        switchChain: vi.fn(async () => undefined),
      };
      const platform = createTestPlatformRuntime();
      const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
          {children}
        </RuntimeRegistryProvider>
      );
      const { result } = renderHook(
        () => ({ signer: useTradingSigner(), status: useTradingSignerStatus() }),
        { wrapper },
      );

      await waitFor(() => expect(result.current.status).toBe("failed"));
      expect(result.current.signer).toBeUndefined();

      await vi.advanceTimersByTimeAsync(1_000);
      await waitFor(() => expect(result.current.signer).toBeDefined());
      expect(result.current.status).toBe("ready");
      expect(getEthereumProvider).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("关联桌面账户（无 master 签名器）：账户地址取会话状态，agent 照样建出签名器（SIGLA-1487）", async () => {
    auth.masterWallet = null;
    auth.agentWallet = makeAgent(AGENT);
    auth.state = {
      kind: "Ready",
      masterAddress: MASTER as Address,
      agentAddress: AGENT as Address,
      builderFeeApprovedTenthsOfBp: 50,
    };
    const { result } = renderSigner();

    await waitFor(() => expect(result.current).toBeDefined());
    expect(result.current?.accountAddress).toBe(MASTER);
    auth.state = undefined;
  });
});
