import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BookNotFoundError, fetchBook } from "./fetchBook";

/**
 * `/book` 的失败分流：**404 = 盘口已终结（服务端事实）**，其余 = 取数失败（可重试）。
 *
 * 混为一谈正是既有线上 bug：任何已结算市场都显示「取数失败」+ 一个永远点不成功的 Retry。
 *
 * fixture 用 2026-07-20 实测的**真实 404 响应体**（FINDINGS §E 阶段二），不编造——
 * 本域出过「照错误文档编 fixture、与实现共享同一误解而恒绿」的事故。
 */
const REAL_404_BODY = '{"error":"No orderbook exists for the requested token id"}';

/** 已结算 updown 窗口 `btc-updown-5m-1784561100` 的 UP token（实测该 token `/book` 返 404）。 */
const SETTLED_TOKEN =
  "60565416279951299838823406319951299838823406319951299838823406319951299838823";

function mockFetch(response: Response): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response)),
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchBook — 404 与其他失败的分流", () => {
  it("404 → BookNotFoundError（终结态，非失败）", async () => {
    mockFetch(
      new Response(REAL_404_BODY, {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(fetchBook(SETTLED_TOKEN)).rejects.toBeInstanceOf(BookNotFoundError);
  });

  it("404 的错误对象带上 token，便于定位是哪一侧终结了", async () => {
    mockFetch(new Response(REAL_404_BODY, { status: 404 }));

    await expect(fetchBook(SETTLED_TOKEN)).rejects.toMatchObject({
      clobTokenId: SETTLED_TOKEN,
    });
  });

  it("⚠️ 回归闸：5xx 不得被误判成终结态——它可重试，404 不可", async () => {
    mockFetch(new Response("upstream exploded", { status: 503 }));

    const failure = await fetchBook(SETTLED_TOKEN).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(BookNotFoundError);
  });

  it("网络层失败（非 HTTP 响应）同样不是终结态", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );

    const failure = await fetchBook(SETTLED_TOKEN).catch((error: unknown) => error);
    expect(failure).not.toBeInstanceOf(BookNotFoundError);
  });
});
