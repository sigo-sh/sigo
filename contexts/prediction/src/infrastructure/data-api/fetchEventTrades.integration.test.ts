/** REST 首屏请求形态：event identity + all-participant + 跨页补全边界 transaction group。 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { dataApiClient } from "./dataApiClient";
import type { DataApiEventTradeDto } from "./dataApiDto";
import {
  EVENT_TRADE_PAGE_LIMIT,
  EVENT_TRADE_RECONCILE_MAX_PAGES,
  EVENT_TRADE_RECONCILE_SCAN_LIMIT,
  fetchEventTrades,
} from "./fetchEventTrades";

vi.mock("./dataApiClient", () => ({
  dataApiClient: { get: vi.fn() },
}));

const mockGet = vi.mocked(dataApiClient.get);

const HASH_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HASH_C = "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

function row(asset: string, transactionHash = HASH_A): DataApiEventTradeDto {
  return {
    side: "BUY",
    asset,
    size: 10,
    price: 0.42,
    timestamp: 1_786_100_704,
    title: "Ordinary market",
    outcome: asset,
    transactionHash,
  };
}

afterEach(() => mockGet.mockReset());

describe("fetchEventTrades", () => {
  it("显式请求当前 event 的 all-participant 第一页，并原样保留同 transaction 多行", async () => {
    mockGet.mockReturnValue({
      json: () => Promise.resolve([row("Yes"), row("No")]),
    } as ReturnType<typeof mockGet>);

    const page = await fetchEventTrades({ eventId: "699735" });

    expect(mockGet).toHaveBeenCalledWith("trades", {
      searchParams: {
        eventId: "699735",
        takerOnly: false,
        limit: EVENT_TRADE_PAGE_LIMIT,
        offset: 0,
      },
    });
    expect(EVENT_TRADE_PAGE_LIMIT).toBe(10);
    expect(page.rawCount).toBe(2);
    expect(page.trades.map((trade) => trade.assetId)).toEqual(["Yes", "No"]);
    expect(page.resolvedReconcileTransactionHashes).toEqual([]);
  });

  it("透传 AbortSignal", async () => {
    mockGet.mockReturnValue({ json: () => Promise.resolve([]) } as ReturnType<typeof mockGet>);
    const signal = new AbortController().signal;

    await fetchEventTrades({ eventId: "699735", signal });

    expect(mockGet).toHaveBeenCalledWith("trades", expect.objectContaining({ signal }));
  });

  it("第十行落在 UpDown 多 fill transaction 时跨页补全整组，但不偷取下一组", async () => {
    const firstPage = Array.from({ length: EVENT_TRADE_PAGE_LIMIT }, (_, index) =>
      row(`token-${index}`),
    );
    mockGet
      .mockReturnValueOnce({ json: () => Promise.resolve(firstPage) } as ReturnType<typeof mockGet>)
      .mockReturnValueOnce({
        json: () => Promise.resolve([row("token-10"), row("token-11"), row("next", HASH_B)]),
      } as ReturnType<typeof mockGet>);

    const page = await fetchEventTrades({ eventId: "805622" });

    expect(page.rawCount).toBe(EVENT_TRADE_PAGE_LIMIT);
    expect(page.trades).toHaveLength(12);
    expect(page.trades.map((trade) => trade.assetId)).toEqual(
      Array.from({ length: 12 }, (_, index) => `token-${index}`),
    );
    expect(mockGet).toHaveBeenNthCalledWith(2, "trades", {
      searchParams: {
        eventId: "805622",
        takerOnly: false,
        limit: EVENT_TRADE_RECONCILE_SCAN_LIMIT,
        offset: EVENT_TRADE_PAGE_LIMIT,
      },
    });
  });

  it("待对账 transaction 已滑出 leading 10 时向后扫描，并只附上目标完整组", async () => {
    mockGet
      .mockReturnValueOnce({
        json: () =>
          Promise.resolve(
            Array.from({ length: EVENT_TRADE_PAGE_LIMIT }, (_, index) => row(`latest-${index}`)),
          ),
      } as ReturnType<typeof mockGet>)
      .mockReturnValueOnce({
        json: () =>
          Promise.resolve([
            ...Array.from({ length: EVENT_TRADE_PAGE_LIMIT - 1 }, (_, index) =>
              row(`middle-${index}`, HASH_B),
            ),
            row("target-a", HASH_C),
            row("target-b", HASH_C),
            row("target-c", HASH_C),
            row("older", HASH_B),
          ]),
      } as ReturnType<typeof mockGet>);

    const page = await fetchEventTrades({
      eventId: "805600",
      reconcileTransactionHashes: [HASH_C],
    });

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(page.rawCount).toBe(EVENT_TRADE_PAGE_LIMIT);
    expect(page.trades).toHaveLength(13);
    expect(page.trades.slice(10).map((trade) => trade.assetId)).toEqual([
      "target-a",
      "target-b",
      "target-c",
    ]);
    expect(page.resolvedReconcileTransactionHashes).toEqual([HASH_C]);
  });

  it("恢复扫描跨多页找到 overlap 时保留 leading edge 到 overlap 的所有完整组", async () => {
    const latest = Array.from({ length: EVENT_TRADE_PAGE_LIMIT }, (_, index) =>
      row(`latest-${index}`, HASH_A),
    );
    const gap = Array.from({ length: EVENT_TRADE_PAGE_LIMIT }, (_, index) =>
      row(`gap-${index}`, HASH_B),
    );
    mockGet
      .mockReturnValueOnce({ json: () => Promise.resolve(latest) } as ReturnType<typeof mockGet>)
      .mockReturnValueOnce({
        json: () => Promise.resolve([...gap, row("overlap-a", HASH_C), row("overlap-b", HASH_C)]),
      } as ReturnType<typeof mockGet>);

    const page = await fetchEventTrades({
      eventId: "805601",
      reconcileTransactionHashes: [HASH_C],
      leadingOverlapTransactionHash: HASH_C,
    });

    expect(page.trades.map((trade) => trade.assetId)).toEqual([
      ...latest.map((dto) => dto.asset!),
      ...gap.map((dto) => dto.asset!),
      "overlap-a",
      "overlap-b",
    ]);
    expect(page.resolvedReconcileTransactionHashes).toEqual([HASH_C]);
  });

  it("eventual indexing 未命中目标时只扫描有限 leading window", async () => {
    let requestCount = 0;
    mockGet.mockImplementation((_path, options) => {
      requestCount += 1;
      const searchParams = options?.searchParams as
        Record<string, string | number | boolean | undefined> | undefined;
      const limit = Number(searchParams?.["limit"]);
      const rows = Array.from({ length: limit }, (_, index) =>
        row(`page-${requestCount}-${index}`, requestCount % 2 === 0 ? HASH_A : HASH_B),
      );
      return { json: () => Promise.resolve(rows) } as ReturnType<typeof mockGet>;
    });

    const page = await fetchEventTrades({
      eventId: "805602",
      reconcileTransactionHashes: [HASH_C],
    });

    expect(mockGet).toHaveBeenCalledTimes(1 + EVENT_TRADE_RECONCILE_MAX_PAGES);
    expect(mockGet).toHaveBeenNthCalledWith(3, "trades", {
      searchParams: {
        eventId: "805602",
        takerOnly: false,
        limit: EVENT_TRADE_RECONCILE_SCAN_LIMIT,
        offset: EVENT_TRADE_PAGE_LIMIT + EVENT_TRADE_RECONCILE_SCAN_LIMIT,
      },
    });
    expect(page.trades.some((trade) => trade.assetId.startsWith("page-3-"))).toBe(false);
  });
});
