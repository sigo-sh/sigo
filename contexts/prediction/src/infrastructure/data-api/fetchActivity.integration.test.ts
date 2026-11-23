/**
 * fetchActivity —— 源的选择 + 分页判据 + type 过滤。
 *
 * 盯死两条最容易静默丢数据的：① 用 `/activity` 而非 `/trades`（后者 takerOnly 默认 true）；
 * ② `rawCount` 而非过滤后长度做分页判据（否则过滤几行就让 Load more 提前消失）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { dataApiClient } from "./dataApiClient";
import type { DataApiActivityDto } from "./dataApiDto";
import { ACTIVITY_PAGE_LIMIT, fetchActivity } from "./fetchActivity";

vi.mock("./dataApiClient", () => ({
  dataApiClient: { get: vi.fn() },
}));

const mockGet = vi.mocked(dataApiClient.get);

function mockRows(rows: readonly DataApiActivityDto[]) {
  mockGet.mockReturnValue({ json: () => Promise.resolve(rows) } as ReturnType<typeof mockGet>);
}

const callArgs = () => mockGet.mock.calls[0]!;
const params = () => (callArgs()[1] as { searchParams: Record<string, unknown> }).searchParams;

afterEach(() => {
  mockGet.mockReset();
});

describe("fetchActivity — 源与取数", () => {
  it("🔴 打 `/activity` 而非 `/trades`（后者 takerOnly 默认 true，会静默隐藏 maker 成交）", async () => {
    mockRows([]);
    await fetchActivity({ account: "0xabc", offset: 0 });
    expect(callArgs()[0]).toBe("activity");
  });

  it("透传 user / limit / offset", async () => {
    mockRows([]);
    await fetchActivity({ account: "0xabc", offset: 200 });
    expect(params()).toMatchObject({ user: "0xabc", limit: ACTIVITY_PAGE_LIMIT, offset: 200 });
  });

  it("透传 AbortSignal", async () => {
    mockRows([]);
    const signal = new AbortController().signal;
    await fetchActivity({ account: "0xabc", offset: 0, signal });
    expect(callArgs()[1]).toMatchObject({ signal });
  });
});

describe("fetchActivity — type 过滤与分页判据", () => {
  it("`DEPOSIT` / `WITHDRAWAL` 不在本 tab（属已砍的 Transfers 面）", async () => {
    mockRows([
      { type: "TRADE", usdcSize: 1 },
      { type: "DEPOSIT", usdcSize: 100 },
      { type: "WITHDRAWAL", usdcSize: 50 },
    ]);
    const page = await fetchActivity({ account: "0xabc", offset: 0 });
    expect(page.activities.map((a) => a.type)).toEqual(["TRADE"]);
  });

  it("🔴 `rawCount` 是**过滤前**的行数——分页判据用它，否则 Load more 会提前消失", async () => {
    // 一页 100 行原始数据，其中 2 行被过滤 ⇒ activities 只有 98。
    const rows: DataApiActivityDto[] = [
      ...Array.from({ length: 98 }, () => ({ type: "TRADE", usdcSize: 1 })),
      { type: "DEPOSIT", usdcSize: 1 },
      { type: "WITHDRAWAL", usdcSize: 1 },
    ];
    mockRows(rows);
    const page = await fetchActivity({ account: "0xabc", offset: 0 });

    expect(page.activities).toHaveLength(98);
    // 若拿 98 判「不满 100 = 到底」，用户剩下的历史就被静默截断了。
    expect(page.rawCount).toBe(100);
  });

  it("收全其余 type（REDEEM / MERGE / REWARD / rebate / 无样本 enum / 未知）", async () => {
    mockRows([
      { type: "TRADE", usdcSize: 1 },
      { type: "REDEEM", usdcSize: 0 }, // 输家侧兑 $0——合法行
      { type: "MERGE", usdcSize: 5 },
      { type: "REWARD", usdcSize: 0.1 },
      { type: "MAKER_REBATE", usdcSize: 2 },
      { type: "YIELD", usdcSize: 3 }, // 无样本 enum
      { type: "SOME_FUTURE_TYPE", usdcSize: 4 }, // 未知：不得让整页炸
    ]);
    const page = await fetchActivity({ account: "0xabc", offset: 0 });
    expect(page.activities).toHaveLength(7);
    expect(page.activities.map((a) => a.shape)).toEqual([
      "trade",
      "market-event",
      "market-event",
      "account-credit",
      "account-credit",
      "generic",
      "generic",
    ]);
  });

  it("不可映射的行（缺 type）丢弃，但仍计入 rawCount（分页判据看服务端）", async () => {
    mockRows([{ type: "TRADE", usdcSize: 1 }, {}]);
    const page = await fetchActivity({ account: "0xabc", offset: 0 });
    expect(page.activities).toHaveLength(1);
    expect(page.rawCount).toBe(2);
  });

  it("空集不炸", async () => {
    mockRows([]);
    const page = await fetchActivity({ account: "0xabc", offset: 0 });
    expect(page.activities).toEqual([]);
    expect(page.rawCount).toBe(0);
  });
});
