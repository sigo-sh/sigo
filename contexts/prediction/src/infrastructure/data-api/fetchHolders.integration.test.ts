/**
 * 盯死请求形态本身：`limit` 缺省是已知的 CF WAF 403 唯一触发面，`offset` 多传一个就是本面不存在的语义。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { HOLDER_FETCH_LIMIT } from "../../domain/entities/PredictionHolder";
import { dataApiClient } from "./dataApiClient";
import type { DataApiHolderGroupDto } from "./dataApiDto";
import { fetchHolders } from "./fetchHolders";

vi.mock("./dataApiClient", () => ({
  dataApiClient: { get: vi.fn() },
}));

const mockGet = vi.mocked(dataApiClient.get);

function mockBody(body: readonly DataApiHolderGroupDto[] | null) {
  mockGet.mockReturnValue({ json: () => Promise.resolve(body) } as ReturnType<typeof mockGet>);
}

const callArgs = () => mockGet.mock.calls[0]!;
const params = () => (callArgs()[1] as { searchParams: Record<string, unknown> }).searchParams;

afterEach(() => {
  mockGet.mockReset();
});

describe("fetchHolders — 请求形态", () => {
  it("打 `/holders`，三个键齐全（`market` 必须是 conditionId，传 tokenId 上游直接 400）", async () => {
    mockBody([]);
    await fetchHolders({ conditionId: "0xcond" });

    expect(callArgs()[0]).toBe("holders");
    expect(params()).toEqual({
      market: "0xcond",
      // 🔴 显式必传：省略 `limit` 是实测到的 Cloudflare WAF 403 唯一触发面。
      limit: HOLDER_FETCH_LIMIT,
      // 钉死上游默认值防它改（⚠️ 官网请求实测没传这个参数，「与官网同档」是推定不是实测）。
      minBalance: 1,
    });
  });

  it("**不传 `offset`**——本端点无 `offset` 语义，50 行一发拉全", async () => {
    mockBody([]);
    await fetchHolders({ conditionId: "0xcond" });

    expect(params()).not.toHaveProperty("offset");
  });

  it("透传 AbortSignal", async () => {
    mockBody([]);
    const signal = new AbortController().signal;
    await fetchHolders({ conditionId: "0xcond", signal });

    expect(callArgs()[1]).toMatchObject({ signal });
  });

  it("顶层 `null` 不炸（本端点的常态返回形态之一）", async () => {
    mockBody(null);

    await expect(fetchHolders({ conditionId: "0xcond" })).resolves.toEqual([]);
  });
});
