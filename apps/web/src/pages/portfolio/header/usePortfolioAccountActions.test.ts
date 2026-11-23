// @vitest-environment jsdom
/**
 * Portfolio 顶栏 EVM ⇄ Core 的 gas 闸：只挡「gas 余额读不到」，从未持有 HYPE（就绪为 0）照常可开，
 * gas 够不够交给弹窗内校验；还在读时归元数据口径，不误报缺 HYPE。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { TestFundsProvider } from "@sigla/funds/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime, type TestSpotRuntimeOptions } from "@sigla/spot/testing";

import { usePortfolioAccountActions } from "./usePortfolioAccountActions";

const ADDRESS = "0x00000000000000000000000000000000000000aa" as Address;

const USDC_METADATA: SpotTokenMetadata = {
  name: "USDC",
  displayName: "USDC",
  index: 0,
  tokenId: "0xeb62eee3685fc4c43992febcd9e75443",
  szDecimals: 8,
  weiDecimals: 8,
  evmContract: { address: "0x2222222222222222222222222222222222222222", extraWeiDecimals: 0 },
  isHyperEvmNative: false,
};

/** HyperEVM gas token（HYPE）：元数据里有它，gas 余额才可能就绪。 */
const HYPE_METADATA: SpotTokenMetadata = {
  name: "HYPE",
  displayName: "HYPE",
  index: 150,
  tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
  szDecimals: 2,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: true,
};

/** master 钱包托管形态；`null` = 本机无 master 签名器（`TestAccountProvider` 据此不给 masterWallet）。 */
let custody: "local" | null = "local";
// EVM Transfer 下拉估值的批量 EVM 侧余额（SIGLA-1293）：真 `useHyperEvmBalancesBatch` 跑在测试 funds runtime 上
// （HyperEVM 读口缺省回空）；账户会话 / account mode 走 `TestAccountProvider`。

/** spot 读模型（余额 / token 反查 / gas 余额）走真 hook + fake runtime；默认 = 两份读都还没回来。 */
let spot: TestSpotRuntimeOptions = {};

function renderActions(address: Address | undefined) {
  const runtime = createTestSpotRuntime(spot);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) =>
    createElement(
      TestAccountProvider,
      {
        account: ADDRESS,
        custody,
        accountMode: {
          info: { userAbstraction: () => Promise.resolve("unifiedAccount" as const) },
        },
      },
      createElement(
        TestFundsProvider,
        { queryClient },
        createElement(
          RuntimeRegistryProvider,
          { create: () => [bindRuntime(spotRuntimeSlot, runtime)] },
          children,
        ),
      ),
    );
  return renderHook(() => usePortfolioAccountActions(address), { wrapper }).result;
}

function evmTransfer() {
  return renderActions(ADDRESS).current.evmTransfer;
}

beforeEach(() => {
  spot = {};
  custody = "local";
});

describe("usePortfolioAccountActions EVM ⇄ Core 的 gas 闸", () => {
  it("🔴 从未持有 HYPE（gas 余额就绪为 0）：可开，弹窗拿到 0 自己校验 gas", async () => {
    // 元数据有 HYPE、账户快照里没有 HYPE 行 ⇒ gas 余额就绪为 0。
    spot = { tokens: [USDC_METADATA, HYPE_METADATA], balances: [] };
    const result = renderActions(ADDRESS);

    await waitFor(() => expect(result.current.evmTransfer.status).toBe("ready"));
    const action = result.current.evmTransfer;
    expect(action.status === "ready" && action.dialogProps().coreHypeBalance.toFixed()).toBe("0");
  });

  it("gas 余额还在读：loading（置灰不给原因），不误报缺 HYPE 或缺元数据", () => {
    expect(evmTransfer()).toEqual({ status: "loading" });
  });

  it("gas 余额读不到：gasBalanceUnavailable", async () => {
    // 元数据已就绪但定位不到 HyperEVM gas token ⇒ gas 余额 unavailable（USDC 元数据照常可用）。
    spot = { tokens: [USDC_METADATA], balances: [] };
    const result = renderActions(ADDRESS);

    await waitFor(() =>
      expect(result.current.evmTransfer).toEqual({
        status: "unavailable",
        reason: "gasBalanceUnavailable",
      }),
    );
  });
});

describe("usePortfolioAccountActions Stake / Link staking 的账户闸（两项各自成项，判定条件相同）", () => {
  const gates = (address: Address | undefined) => {
    const { stake, linkStaking } = renderActions(address).current;
    return { stake, linkStaking };
  };

  it("已连接 master 钱包：两项都 ready", () => {
    expect(gates(ADDRESS)).toEqual({
      stake: { status: "ready" },
      linkStaking: { status: "ready" },
    });
  });

  it("未连接：两项都 connectRequired", () => {
    const blocked = { status: "unavailable", reason: "connectRequired" };
    expect(gates(undefined)).toEqual({ stake: blocked, linkStaking: blocked });
  });

  it("没有 master 钱包：两项都 masterRequired", () => {
    custody = null;
    const blocked = { status: "unavailable", reason: "masterRequired" };
    expect(gates(ADDRESS)).toEqual({ stake: blocked, linkStaking: blocked });
  });
});
