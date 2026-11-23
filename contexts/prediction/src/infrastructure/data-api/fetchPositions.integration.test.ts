/**
 * fetchPositions —— **拒绝静默截断**的四条判据（ADR-0065 Addendum 6 I-6）。
 *
 * 这四条全在 fetcher 层（不在 hook）：mock 掉 `dataApiClient`，验取数契约本身。
 * 一个「少了几行但自洽」的持仓表是这页最坏的一类 bug——不报错、数字自洽、就是少了钱，
 * 故这些测试盯的是**取数的完整性**，不是渲染。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { dataApiClient } from "./dataApiClient";
import type { DataApiPositionDto } from "./dataApiDto";
import { fetchPositions, PredictionPositionsTruncatedError } from "./fetchPositions";

vi.mock("./dataApiClient", () => ({
  dataApiClient: { get: vi.fn() },
}));

const mockGet = vi.mocked(dataApiClient.get);

/** 让 `dataApiClient.get(...).json()` 按 offset 依次返回给定的页。 */
function mockPages(pages: readonly (readonly DataApiPositionDto[])[]) {
  let call = 0;
  mockGet.mockImplementation(
    () => ({ json: () => Promise.resolve(pages[call++] ?? []) }) as ReturnType<typeof mockGet>,
  );
}

/** 造 n 行合法持仓（asset 唯一即可，其余走 mapper 兜底）。 */
function rows(n: number, currentValue = 1): DataApiPositionDto[] {
  return Array.from({ length: n }, (_, i) => ({ asset: `0x${i}`, currentValue }));
}

/** 取某次调用传出的 searchParams。 */
const paramsOfCall = (i: number) =>
  (mockGet.mock.calls[i]?.[1] as { searchParams: Record<string, unknown> }).searchParams;

afterEach(() => {
  mockGet.mockReset();
});

describe("fetchPositions — 取数不静默截断", () => {
  it("🔴 `sizeThreshold=0` 必传（官方默认 1 会静默隐藏碎仓）", async () => {
    mockPages([[]]);
    await fetchPositions({ account: "0xabc" });
    expect(paramsOfCall(0)["sizeThreshold"]).toBe(0);
    expect(paramsOfCall(0)["user"]).toBe("0xabc");
  });

  it("🔴 续拉至不满为止（满页与被截断在响应里不可区分，只能靠拉到不满自证到底）", async () => {
    // 500 + 500 + 3 ⇒ 第三页不满 = 到底。
    mockPages([rows(500), rows(500), rows(3)]);
    const positions = await fetchPositions({ account: "0xabc" });

    expect(positions).toHaveLength(1003);
    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(paramsOfCall(0)["offset"]).toBe(0);
    expect(paramsOfCall(1)["offset"]).toBe(500);
    expect(paramsOfCall(2)["offset"]).toBe(1000);
  });

  it("恰好满页后返空页 → 停（不把空页当第 0 行，也不多拉）", async () => {
    mockPages([rows(500), []]);
    const positions = await fetchPositions({ account: "0xabc" });
    expect(positions).toHaveLength(500);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("单页不满 → 一次就停（不做无谓的第二次请求）", async () => {
    mockPages([rows(7)]);
    const positions = await fetchPositions({ account: "0xabc" });
    expect(positions).toHaveLength(7);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("🔴 撞 `offset` 顶（10000）→ 抛错响亮报出，**不返回部分结果冒充全部**", async () => {
    // 20 页满页 ⇒ offset 走到 10000 时撞顶。
    mockPages(Array.from({ length: 20 }, () => rows(500)));
    await expect(fetchPositions({ account: "0xabc" })).rejects.toBeInstanceOf(
      PredictionPositionsTruncatedError,
    );
    // 撞顶后不再继续打请求。
    expect(mockGet).toHaveBeenCalledTimes(20);
  });

  it("撞顶错误带上已取行数（供文案），但那**不是**全部", async () => {
    mockPages(Array.from({ length: 20 }, () => rows(500)));
    await expect(fetchPositions({ account: "0xabc" })).rejects.toMatchObject({
      name: "PredictionPositionsTruncatedError",
      fetchedCount: 10_000,
    });
  });

  it("🔴 按 `currentValue` 降序（非官方默认 sortBy=TOKENS 的 share 数序）", async () => {
    // 官方默认序会把「1000 股 @1¢」排在「10 股 @90¢」前——即最不值钱的排最前。
    mockPages([
      [
        { asset: "0xdust", size: 1000, currentValue: 10 },
        { asset: "0xbig", size: 10, currentValue: 900 },
        { asset: "0xmid", size: 50, currentValue: 400 },
      ],
    ]);
    const positions = await fetchPositions({ account: "0xabc" });
    expect(positions.map((p) => p.asset)).toEqual(["0xbig", "0xmid", "0xdust"]);
  });

  it("排序跨页生效（全集排序，不是每页各排各的）", async () => {
    mockPages([
      [...rows(499, 1), { asset: "0xsmall", currentValue: 5 }],
      [{ asset: "0xhuge", currentValue: 999 }],
    ]);
    const positions = await fetchPositions({ account: "0xabc" });
    // 第二页的大仓要排到第一页那些行前面。
    expect(positions[0]!.asset).toBe("0xhuge");
    expect(positions[1]!.asset).toBe("0xsmall");
  });

  it("无法映射的行（缺 asset）被丢弃，不炸整页", async () => {
    mockPages([[{ asset: "0xok", currentValue: 1 }, { asset: null }, {}]]);
    const positions = await fetchPositions({ account: "0xabc" });
    expect(positions).toHaveLength(1);
    expect(positions[0]!.asset).toBe("0xok");
  });

  it("透传 AbortSignal（换地址 / 卸载时能取消在途请求）", async () => {
    mockPages([[]]);
    const signal = new AbortController().signal;
    await fetchPositions({ account: "0xabc", signal });
    expect(mockGet.mock.calls[0]?.[1]).toMatchObject({ signal });
  });
});
