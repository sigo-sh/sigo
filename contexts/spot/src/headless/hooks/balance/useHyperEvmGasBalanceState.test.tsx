// @vitest-environment jsdom
/**
 * HyperEVM gas 余额三态：「还在读」「读不到」与「从未持有 HYPE」必须分得开——
 * 后者是确定的 0，不能和前两者一起压成 null（那会让从未持有 HYPE 的账户整列 Transfer 被挡）。
 */
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotRuntimeProvider } from "../../providers/SpotRuntimeProvider";
import { useSpotMarkets } from "../market-data/useSpotMarkets";
import { useHyperEvmGasBalanceState } from "./useHyperEvmGasBalanceState";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
/** testnet 的 HyperEVM gas token index（同官方 bundle `l3`）。 */
const TESTNET_HYPE = 1105;

const USDC_TOKEN = {
  name: "USDC",
  szDecimals: 8,
  weiDecimals: 8,
  tokenId: "0xusdc",
  isCanonical: true,
  index: 0,
};
const HYPE_TOKEN = {
  name: "HYPE",
  szDecimals: 2,
  weiDecimals: 8,
  tokenId: "0xhype",
  isCanonical: false,
  index: TESTNET_HYPE,
};
const USDC_ROW = { coin: "USDC", token: 0, total: "12.5", hold: "0", entryNtl: "0" };

const pending = <T,>(): Promise<T> => new Promise<T>(() => undefined);

interface Fixture {
  readonly tokens?: ReadonlyArray<typeof USDC_TOKEN>;
  readonly balances?: ReadonlyArray<typeof USDC_ROW>;
  /** 元数据永不返回（首帧未到）。 */
  readonly metadataPending?: boolean;
  /** 账户快照永不返回（首帧未到）。 */
  readonly accountPending?: boolean;
}

function setup(address: Address | undefined, fixture: Fixture = {}) {
  const {
    tokens = [USDC_TOKEN, HYPE_TOKEN],
    balances = [USDC_ROW],
    metadataPending = false,
    accountPending = false,
  } = fixture;
  const infoClient = {
    spotMetaAndAssetCtxs: () =>
      metadataPending ? pending() : Promise.resolve([{ universe: [], tokens }, []]),
    // HTTP 兜底账户源（SIGLA-704 起为 spotClearinghouseState，直接返回 spotState 形状）
    spotClearinghouseState: () =>
      accountPending ? pending() : Promise.resolve({ balances, tokenToPortfolioBorrowRatio: [] }),
  } as unknown as InfoClient;

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SpotRuntimeProvider
        deps={{
          infoClient,
          ...new FakeSubscriptionClient().realtime(),
          network: "testnet",
          orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
          isOnline: () => true,
        }}
      >
        {children}
      </SpotRuntimeProvider>
    </QueryClientProvider>
  );

  const { result } = renderHook(
    () => ({
      gas: useHyperEvmGasBalanceState(address, ACTIVE_MARKET_DATA_DEMAND),
      metadataReady: useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND).isReady,
    }),
    { wrapper },
  );
  return result;
}

describe("useHyperEvmGasBalanceState", () => {
  it("🔴 从未持有 HYPE（spotState 无 gas token 行）⇒ ready + 0，而不是读不到", async () => {
    const result = setup(USER);

    await waitFor(() => expect(result.current.gas.status).toBe("ready"));
    const { gas } = result.current;
    expect(gas.status === "ready" && gas.balance.toFixed()).toBe("0");
  });

  it("持有 HYPE ⇒ ready + spot 侧可动用额（total − hold）", async () => {
    const result = setup(USER, {
      balances: [
        USDC_ROW,
        { coin: "HYPE", token: TESTNET_HYPE, total: "2.5", hold: "0.4", entryNtl: "0" },
      ],
    });

    await waitFor(() => expect(result.current.gas.status).toBe("ready"));
    const { gas } = result.current;
    expect(gas.status === "ready" && gas.balance.toFixed()).toBe("2.1");
  });

  it("元数据首帧未到 ⇒ loading", () => {
    const result = setup(USER, { metadataPending: true });

    expect(result.current.gas).toEqual({ status: "loading" });
  });

  it("元数据已到、账户帧未到 ⇒ loading（不当成 0）", async () => {
    const result = setup(USER, { accountPending: true });

    // 元数据落地后仍是 loading：卡住它的是账户帧。
    await waitFor(() => expect(result.current.metadataReady).toBe(true));
    expect(result.current.gas).toEqual({ status: "loading" });
  });

  it("元数据里没有 gas token ⇒ unavailable", async () => {
    const result = setup(USER, { tokens: [USDC_TOKEN] });

    await waitFor(() => expect(result.current.gas).toEqual({ status: "unavailable" }));
  });

  it("未连接 ⇒ unavailable", async () => {
    const result = setup(undefined);

    await waitFor(() => expect(result.current.gas).toEqual({ status: "unavailable" }));
  });
});
