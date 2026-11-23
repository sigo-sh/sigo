// @vitest-environment jsdom
/**
 * usePredictionOpenOrders —— 解锁门 / 富化 join / 乐观撤单 / 换账户重锁（Orders tab 内核）。
 *
 * 注入 fake `createClobOrdersClient` + `fetchMarketsByTokenIds` 脱链脱网：验的是**编排逻辑**
 * （不弹签前不发请求、DTO→entity+富化、撤单乐观移除、切地址重锁），SDK/网络另由 mainnet 冒烟验。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { WalletClient } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PolymarketWallet } from "../../../domain/entities/PolymarketWallet";
import type { OrderMarketMeta } from "../../../domain/entities/PredictionOrder";
import {
  createClobOrdersClient,
  type ClobOpenOrderDto,
  type ClobOrdersClient,
} from "../../../infrastructure/clob/createClobOrdersClient";
import { fetchMarketsByTokenIds } from "../../../infrastructure/gamma/fetch/fetchMarketsByTokenIds";
import { usePredictionOpenOrders } from "./usePredictionOpenOrders";

vi.mock("../../../infrastructure/clob/createClobOrdersClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../infrastructure/clob/createClobOrdersClient")>();
  return { ...actual, createClobOrdersClient: vi.fn() };
});
vi.mock("../../../infrastructure/gamma/fetch/fetchMarketsByTokenIds", () => ({
  fetchMarketsByTokenIds: vi.fn(),
}));

const mockCreate = vi.mocked(createClobOrdersClient);
const mockEnrich = vi.mocked(fetchMarketsByTokenIds);

const ADDR = "0x000000000000000000000000000000000000dEaD" as const;
const ADDR2 = "0x000000000000000000000000000000000000bEEF" as const;

const wallet = (address: string) =>
  new PolymarketWallet({
    address: address as `0x${string}`,
    kind: "deposit-wallet-beacon",
    owner: ADDR,
  });

const dto = (id: string, overrides: Partial<ClobOpenOrderDto> = {}): ClobOpenOrderDto => ({
  id,
  status: "live",
  market: "0xcond",
  asset_id: "tok-1",
  side: "BUY",
  original_size: "1000",
  size_matched: "0",
  price: "0.42",
  outcome: "Yes",
  expiration: "0",
  order_type: "GTC",
  ...overrides,
});

const getWalletClient = () => Promise.resolve({} as WalletClient);

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

/** fake authed client；`list` 可换（模拟撤单后服务端真相）。 */
function fakeClient(overrides: Partial<ClobOrdersClient> = {}): ClobOrdersClient {
  return {
    listOpenOrders: vi.fn().mockResolvedValue([dto("a"), dto("b")]),
    cancel: vi.fn().mockResolvedValue(undefined),
    cancelAll: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

afterEach(() => {
  mockCreate.mockReset();
  mockEnrich.mockReset();
});

describe("usePredictionOpenOrders", () => {
  it("🔴 未解锁 → 不派生 creds、不发请求、orders 空", async () => {
    mockCreate.mockResolvedValue(fakeClient());
    mockEnrich.mockResolvedValue(new Map());
    const { result } = renderHook(
      () => usePredictionOpenOrders({ active: wallet(ADDR), getWalletClient }),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.unlocked).toBe(false);
    expect(result.current.orders).toEqual([]);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("unlock() → 派生 creds、列挂单、Gamma 富化 join", async () => {
    mockCreate.mockResolvedValue(fakeClient());
    const meta: OrderMarketMeta = {
      title: "Will BTC close above $120k?",
      subtitle: "Crypto",
      icon: "https://i/x.png",
    };
    mockEnrich.mockResolvedValue(new Map([["0xcond", meta]]));

    const { result } = renderHook(
      () => usePredictionOpenOrders({ active: wallet(ADDR), getWalletClient }),
      { wrapper: makeWrapper() },
    );

    act(() => result.current.unlock());

    await waitFor(() => expect(result.current.orders.length).toBe(2));
    expect(result.current.unlocked).toBe(true);
    expect(mockCreate).toHaveBeenCalledOnce();
    expect(result.current.orders[0]!.title).toBe("Will BTC close above $120k?");
    expect(result.current.orders[0]!.total.toString()).toBe("420");
  });

  it("cancel(id) → 乐观移除 + 收尾重取矫正为服务端真相", async () => {
    // 有状态 fake：cancel 后服务端真相就少了那行 ⇒ 验乐观帧 + invalidate 重取一致收敛。
    const live = new Map([
      ["a", dto("a")],
      ["b", dto("b")],
    ]);
    mockCreate.mockResolvedValue({
      listOpenOrders: vi.fn().mockImplementation(() => Promise.resolve([...live.values()])),
      cancel: vi.fn().mockImplementation((id: string) => {
        live.delete(id);
        return Promise.resolve();
      }),
      cancelAll: vi.fn().mockResolvedValue(undefined),
    });
    mockEnrich.mockResolvedValue(new Map());
    const { result } = renderHook(
      () => usePredictionOpenOrders({ active: wallet(ADDR), getWalletClient }),
      { wrapper: makeWrapper() },
    );
    act(() => result.current.unlock());
    await waitFor(() => expect(result.current.orders.length).toBe(2));

    await act(async () => {
      await result.current.cancel("a");
    });
    await waitFor(() => expect(result.current.orders.length).toBe(1));
    expect(result.current.orders.some((o) => o.id === "a")).toBe(false);
    expect(result.current.orders[0]!.id).toBe("b");
  });

  it("🔴 换账户自动重锁（不对新地址静默弹签）", async () => {
    mockCreate.mockResolvedValue(fakeClient());
    mockEnrich.mockResolvedValue(new Map());
    const initialProps: { addr: string } = { addr: ADDR };
    const { result, rerender } = renderHook(
      ({ addr }: { addr: string }) =>
        usePredictionOpenOrders({ active: wallet(addr), getWalletClient }),
      { wrapper: makeWrapper(), initialProps },
    );
    act(() => result.current.unlock());
    await waitFor(() => expect(result.current.unlocked).toBe(true));

    rerender({ addr: ADDR2 });
    expect(result.current.unlocked).toBe(false);
  });
});
