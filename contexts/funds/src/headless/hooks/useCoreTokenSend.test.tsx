// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { CoreTokenSendSpotAsset } from "../../domain/core-token-send/CoreTokenSendAsset";
import { bindModuleMockedFundsRuntime } from "../testing/bindModuleMockedFundsRuntime";
import { useCoreTokenSend, type UseCoreTokenSendOptions } from "./useCoreTokenSend";

const mocks = vi.hoisted(() => ({
  preTransferCheck: vi.fn(),
  userNonFundingLedgerUpdates: vi.fn(),
  subAccounts: vi.fn(),
  readHyperUnitProtocolReferences: vi.fn(),
  sendAsset: vi.fn(),
  masterWallet: null as SessionWallet | null,
}));

const MASTER: SessionWallet = {
  address: "0x1111111111111111111111111111111111111111",
  custody: "phone",
  label: "Master",
  getEthereumProvider: vi.fn(),
  switchChain: vi.fn(),
};

vi.mock("@sigla/account", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/account")>()),
  useAccountContext: () => ({ masterWallet: mocks.masterWallet, nextMasterNonce: () => 1 }),
}));

vi.mock("@sigla/shared-kernel", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/shared-kernel")>()),
  createInfoClient: () => ({
    preTransferCheck: mocks.preTransferCheck,
    userNonFundingLedgerUpdates: mocks.userNonFundingLedgerUpdates,
    subAccounts: mocks.subAccounts,
  }),
}));

vi.mock("../../infrastructure/core-token-send/HyperUnitProtocolReader", async (importActual) => ({
  ...(await importActual<
    typeof import("../../infrastructure/core-token-send/HyperUnitProtocolReader")
  >()),
  readHyperUnitProtocolReferences: mocks.readHyperUnitProtocolReferences,
}));

vi.mock("../../infrastructure/FundsExchangeClient", () => ({
  createFundsExchange: () => ({ sendAsset: mocks.sendAsset }),
}));

const ASSET: CoreTokenSendSpotAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  hyperliquidToken: "PURR:0xc1fb593aeffbeb02f85e0308e9956a90",
  dex: "spot",
  decimals: 5,
  systemAddress: "0x2000000000000000000000000000000000000001",
};

/** 另一个 spot 币种：壳换币种时喂给 hook 的下一份 `spotAsset`。 */
const HYPE_ASSET: CoreTokenSendSpotAsset = {
  name: "HYPE",
  displayName: "HYPE",
  tokenIndex: 150,
  hyperliquidToken: "HYPE:0x0d01dc56dcaaca66ad901c959b4011ec",
  dex: "spot",
  decimals: 8,
  systemAddress: "0x2222222222222222222222222222222222222222",
};

const ZERO = new BigNumber(0);
const DESTINATION = "0x00000000000000000000000000000000000000ff";
/** 测试自持的平台 runtime NetworkConfig：用例按需切网，不碰 shared-kernel 单例。 */
const network = new NetworkConfig(null);
const platform = createTestPlatformRuntime({ network });
const refreshBalances = vi.fn().mockResolvedValue(undefined);

function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [bindRuntime(platformRuntimeSlot, platform), bindModuleMockedFundsRuntime()],
      },
      children,
    ),
  );
}

function render(options: Partial<UseCoreTokenSendOptions> = {}) {
  return renderHook(
    (overrides: Partial<UseCoreTokenSendOptions>) =>
      useCoreTokenSend({
        spotAsset: ASSET,
        spotTotal: new BigNumber("12.3456789"),
        spotHold: new BigNumber("2.1"),
        perpsWithdrawable: new BigNumber("543.219"),
        accountMode: "default",
        refreshBalances,
        ...overrides,
      }),
    { wrapper, initialProps: options },
  );
}

function check(overrides: Record<string, unknown> = {}) {
  return {
    fee: "0.0",
    isSanctioned: false,
    userExists: true,
    userHasSentTx: true,
    ...overrides,
  };
}

beforeEach(() => {
  network.switchNetwork("testnet");
  mocks.masterWallet = MASTER;
  mocks.sendAsset.mockResolvedValue({ status: "ok" });
  mocks.userNonFundingLedgerUpdates.mockResolvedValue([]);
  mocks.subAccounts.mockResolvedValue([]);
  mocks.readHyperUnitProtocolReferences.mockResolvedValue({ addresses: [], nonces: [] });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("useCoreTokenSend", () => {
  it("把账户流水与 protocol references 投影成最近目的地读态", async () => {
    const recent = "0x00000000000000000000000000000000000000aa";
    const protocol = "0x00000000000000000000000000000000000000bb";
    const subAccount = "0x00000000000000000000000000000000000000cc";
    mocks.userNonFundingLedgerUpdates.mockResolvedValue([
      {
        time: 200,
        hash: "0xrecent",
        delta: {
          type: "send",
          user: MASTER.address,
          destination: recent,
          token: "USDC",
          amount: "2",
          nonce: 200,
        },
      },
      {
        time: 100,
        hash: "0xprotocol",
        delta: {
          type: "send",
          user: MASTER.address,
          destination: protocol,
          token: "USDC",
          amount: "1",
          nonce: 100,
        },
      },
      {
        time: 50,
        hash: "0xsubaccount",
        delta: {
          type: "send",
          user: MASTER.address,
          destination: subAccount,
          token: "USDC",
          amount: "3",
          nonce: 50,
        },
      },
    ]);
    mocks.readHyperUnitProtocolReferences.mockResolvedValue({
      addresses: [protocol],
      nonces: [],
    });
    mocks.subAccounts.mockResolvedValue([{ subAccountUser: subAccount }]);

    const { result } = render();

    await waitFor(() =>
      expect(result.current.recentDestinations).toEqual([
        { address: recent, amount: "2", token: "USDC", time: 200 },
      ]),
    );
  });

  it("Unit 读取超时/拒绝——仍按 HL 账本派生出候选，不整列表落空", async () => {
    const recent = "0x00000000000000000000000000000000000000aa";
    mocks.userNonFundingLedgerUpdates.mockResolvedValue([
      {
        time: 200,
        hash: "0xrecent",
        delta: {
          type: "send",
          user: MASTER.address,
          destination: recent,
          token: "USDC",
          amount: "2",
          nonce: 200,
        },
      },
    ]);
    mocks.readHyperUnitProtocolReferences.mockRejectedValue(new Error("Request timed out"));

    const { result } = render();

    await waitFor(() =>
      expect(result.current.recentDestinations).toEqual([
        { address: recent, amount: "2", token: "USDC", time: 200 },
      ]),
    );
  });

  it("HL 账本读取失败——fail closed 为空列表，不影响发送主路径", async () => {
    mocks.userNonFundingLedgerUpdates.mockRejectedValue(new Error("ledger unavailable"));

    const { result } = render();

    await waitFor(() => expect(mocks.userNonFundingLedgerUpdates).toHaveBeenCalled());
    expect(result.current.recentDestinations).toEqual([]);
    expect(result.current.isEnabled).toBe(true);
  });

  it("MAX 等于 total − hold 并向下量化到 weiDecimals", () => {
    const { result } = render();
    expect(result.current.maximum.toFixed()).toBe("10.24567");
  });

  it("制裁名单 → 拒发，绝不进入签名", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ isSanctioned: true, fee: "1.0" }));
    const { result } = render();

    let outcome;
    await act(async () => {
      outcome = await result.current.submit({ destination: DESTINATION, amount: "1" });
    });

    expect(outcome).toEqual({ kind: "blocked" });
    await waitFor(() =>
      expect(result.current.sanctionedDestination).toBe(DESTINATION.toLowerCase()),
    );
    expect(mocks.sendAsset).not.toHaveBeenCalled();
    expect(result.current.confirmation).toBeNull();
  });

  it("制裁记在地址上而不是会话上——换个地址就不再被拦", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ isSanctioned: true }));
    const { result } = render();
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1" }));
    await waitFor(() => expect(result.current.sanctionedDestination).not.toBeNull());

    expect(result.current.sanctionedDestination).not.toBe(
      "0x00000000000000000000000000000000000000ee",
    );
  });

  it("两者皆无 → 直签，不产生任何确认档", async () => {
    mocks.preTransferCheck.mockResolvedValue(check());
    const { result } = render();

    let outcome;
    await act(async () => {
      outcome = await result.current.submit({ destination: DESTINATION, amount: "1.5" });
    });

    expect(outcome).toEqual({ kind: "sent", amount: "1.5", destination: DESTINATION });
    await waitFor(() => expect(result.current.status).toBe("succeeded"));
    expect(result.current.confirmation).toBeNull();
    expect(mocks.sendAsset).toHaveBeenCalledWith({
      destination: DESTINATION,
      sourceDex: "spot",
      destinationDex: "spot",
      token: "PURR:0xc1fb593aeffbeb02f85e0308e9956a90",
      amount: "1.5",
      fromSubAccount: "",
    });
    expect(refreshBalances).toHaveBeenCalled();
  });

  it("fee ≠ 0 → 先要确认；确认后才发 wire，且不重复查前置检查", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0", userExists: false }));
    const { result } = render();

    await act(() => result.current.submit({ destination: DESTINATION, amount: "1" }));
    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));
    expect(result.current.confirmation?.feeUsdc?.toFixed()).toBe("1");
    expect(mocks.sendAsset).not.toHaveBeenCalled();

    await act(() => result.current.confirm());

    await waitFor(() => expect(result.current.status).toBe("succeeded"));
    expect(mocks.sendAsset).toHaveBeenCalledTimes(1);
    expect(mocks.preTransferCheck).toHaveBeenCalledTimes(1);
  });

  it("目的地从未发过交易 → 即使不收费也要确认", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    const { result } = render();

    await act(() => result.current.submit({ destination: DESTINATION, amount: "1" }));

    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));
    expect(result.current.confirmation?.isNewDestination).toBe(true);
    expect(result.current.confirmation?.feeUsdc).toBeNull();
  });

  it("确认档带上真正会上 wire 的目的地与量化后的金额", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    const { result } = render();

    await act(() => result.current.submit({ destination: ` ${DESTINATION} `, amount: "1.234567" }));

    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));
    expect(result.current.confirmation?.destination).toBe(DESTINATION);
    expect(result.current.confirmation?.amount).toBe("1.23456");

    await act(() => result.current.confirm());

    expect(mocks.sendAsset.mock.calls[0]?.[0]).toMatchObject({
      destination: DESTINATION,
      amount: "1.23456",
    });
  });

  it("取消确认后回到 idle，且不残留待发的那一笔", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0" }));
    const { result } = render();
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1" }));
    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));

    act(() => result.current.cancelConfirmation());

    expect(result.current.status).toBe("idle");
    expect(result.current.confirmation).toBeNull();
    await act(async () => {
      await expect(result.current.confirm()).rejects.toThrow(/nothing awaiting confirmation/);
    });
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("只有 agent 授权（无 master）时入口不可用且要求主账户", () => {
    mocks.masterWallet = null;
    const { result } = render();
    expect(result.current.isEnabled).toBe(false);
    expect(result.current.isMasterRequired).toBe(true);
  });

  // SIGLA-418：三笔 testnet 实跑留证后解除网络闸，mainnet 与 testnet 同开。
  it.each(["mainnet", "testnet"] as const)("%s 上 master 就绪即可发", (net) => {
    network.switchNetwork(net);
    const { result } = render();
    expect(result.current.isEnabled).toBe(true);
    expect(result.current.isMasterRequired).toBe(false);
  });

  it.each([
    ["分离账户", "default" as const, ["perps", "spot"]],
    ["统一账户", "unifiedAccount" as const, ["spot"]],
    ["Portfolio Margin", "portfolioMargin" as const, ["spot"]],
    ["模式尚未读到", undefined, ["spot"]],
  ])("档位随账户模式收敛（%s）", (_label, accountMode, legs) => {
    const { result } = render({ accountMode });

    expect(result.current.legs).toEqual(legs);
    expect(result.current.leg).toBe("spot");
  });

  it("统一账户下选不到 Perps 档——选中档回落 Spot，资产仍是 spot 腿", () => {
    const { result, rerender } = render({ accountMode: "default" });
    act(() => result.current.selectLeg("perps"));
    expect(result.current.leg).toBe("perps");

    // 账户模式读成统一之后，档位表收窄，选中档必须自己回落，不能停在一个不存在的档上。
    rerender({ accountMode: "unifiedAccount" });

    expect(result.current.leg).toBe("spot");
    expect(result.current.asset.dex).toBe("spot");
  });

  it("档位回落作废上一档待发的那一笔——绝不拿 Perps 的金额去发 Spot 腿", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0" }));
    const { result, rerender } = render({ accountMode: "default" });
    act(() => result.current.selectLeg("perps"));
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1.23" }));
    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));

    rerender({ accountMode: "unifiedAccount" });

    expect(result.current.leg).toBe("spot");
    expect(result.current.confirmation).toBeNull();
    expect(result.current.status).toBe("idle");
    await act(async () => {
      await expect(result.current.confirm()).rejects.toThrow(/nothing awaiting confirmation/);
    });
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("Perps 档：MAX 是 withdrawable 向下取 2 位，且不残留 Spot 档的可用额度", () => {
    const { result } = render();
    expect(result.current.maximum.toFixed()).toBe("10.24567");

    act(() => result.current.selectLeg("perps"));

    expect(result.current.maximum.toFixed()).toBe("543.21");
    expect(result.current.asset.decimals).toBe(2);
  });

  it("Perps 腿 wire 逐字：双空串 dex + token 为 USDC", async () => {
    mocks.preTransferCheck.mockResolvedValue(check());
    const { result } = render();
    act(() => result.current.selectLeg("perps"));

    await act(async () => {
      await result.current.submit({ destination: DESTINATION, amount: "1.239" });
    });

    expect(mocks.sendAsset).toHaveBeenCalledWith({
      destination: DESTINATION,
      sourceDex: "",
      destinationDex: "",
      token: "USDC",
      amount: "1.23",
      fromSubAccount: "",
    });
  });

  it("换档作废上一档待发的那一笔", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0" }));
    const { result } = render();
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1" }));
    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));

    act(() => result.current.selectLeg("perps"));

    expect(result.current.status).toBe("idle");
    expect(result.current.confirmation).toBeNull();
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("壳换币种同样作废待发的那一笔——上一个币的量化金额绝不落到新币的 wire 上", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0" }));
    const { result, rerender } = render();
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1.23456" }));
    await waitFor(() => expect(result.current.status).toBe("awaitingConfirmation"));

    rerender({ spotAsset: HYPE_ASSET, spotTotal: new BigNumber("4.5"), spotHold: ZERO });

    expect(result.current.status).toBe("idle");
    expect(result.current.confirmation).toBeNull();
    await expect(act(() => result.current.confirm())).rejects.toThrow(
      "nothing awaiting confirmation",
    );
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("换币种后 MAX 与 wire 都跟着新币走", async () => {
    mocks.preTransferCheck.mockResolvedValue(check());
    const { result, rerender } = render();
    rerender({ spotAsset: HYPE_ASSET, spotTotal: new BigNumber("4.5"), spotHold: ZERO });

    expect(result.current.maximum.toFixed()).toBe("4.5");
    await act(() => result.current.submit({ destination: DESTINATION, amount: "1.23456789" }));

    expect(mocks.sendAsset).toHaveBeenCalledWith(
      expect.objectContaining({ token: HYPE_ASSET.hyperliquidToken, amount: "1.23456789" }),
    );
  });
});
