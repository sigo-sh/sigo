// @vitest-environment node
/**
 * `/api/prediction/v1/crypto-price` 代理 —— 盯**参数白名单 + 缓存分档 + 上游失败形状**。
 *
 * 白名单在这里是**两重闸**，两重都要测：
 * 1. **安全**：不做开放转发器（否则就是 SSRF 洞）。
 * 2. **金融正确性**：上游对未知 `variant` **返 200 而非 400**、并给出**另一组数**
 *    （`fifteenminute` vs 正确的 `fifteen` 实测差 40+ USD）⇒ 放行一个没校验的 variant
 *    等于让用户照着一条错的 Price to Beat 参考线交易。校验必须发生在放行**之前**。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";

const ORIGIN = "https://sigla.pro";
const NOW = 1_784_617_200_000;
const START = "2026-07-21T07:00:00Z";
const END = "2026-07-21T07:05:00Z";

/** 顶在 ACL 出口而非 `fetch` 上——上游 DTO 归一自有其单测，此处测的是路由与守卫。 */
const fetchCryptoWindow = vi.hoisted(() => vi.fn());
vi.mock("@sigla/prediction/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/prediction/server")>();
  return { ...actual, fetchCryptoWindow };
});

function req(
  params: Partial<Record<string, string>> = {},
  init?: { method?: string; ip?: string },
): Request {
  const search = new URLSearchParams({
    symbol: "BTC",
    variant: "fiveminute",
    eventStartTime: START,
    endDate: END,
    ...params,
  });
  // 省略的参数（显式传 undefined）要真的从 query 里去掉。
  for (const [k, v] of Object.entries(params)) if (v === undefined) search.delete(k);
  const headers = new Headers({ "CF-Connecting-IP": init?.ip ?? `ip-${search.toString()}` });
  return new Request(`${ORIGIN}/api/prediction/v1/crypto-price?${search.toString()}`, {
    method: init?.method ?? "GET",
    headers,
  });
}

/** 打一次端点（固定时钟 NOW，无需任何 binding——本端点零密钥零鉴权）。 */
function cryptoPrice(request: Request): Promise<Response> {
  return Promise.resolve(createServerApp({ now: () => NOW }).request(request, undefined, {}));
}

const LIVE_DTO = { openPrice: 65869.34813, closePrice: null, completed: false, incomplete: true };
const SETTLED_DTO = {
  openPrice: 65866.56833103154,
  closePrice: 65866.45271609367,
  completed: true,
  incomplete: false,
};

beforeEach(() => {
  fetchCryptoWindow.mockReset();
  fetchCryptoWindow.mockResolvedValue(LIVE_DTO);
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/prediction/v1/crypto-price — 参数白名单（不可商量的那条）", () => {
  it("合法参数 → 200 + 上游 DTO 透传", async () => {
    const res = await cryptoPrice(req());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(LIVE_DTO);
  });

  it("🔴 未知 variant → 400，**绝不转发**", async () => {
    const res = await cryptoPrice(req({ variant: "bogus" }));
    expect(res.status).toBe(400);
    expect(fetchCryptoWindow).not.toHaveBeenCalled();
  });

  it("🔴 `fifteenminute` 被拒 —— 上游会 200 + 另一组数，放行就是让用户看错的参考线", async () => {
    const res = await cryptoPrice(req({ variant: "fifteenminute" }));
    expect(res.status).toBe(400);
    expect(fetchCryptoWindow).not.toHaveBeenCalled();
  });

  it("`fifteen`（正确的那个）放行", async () => {
    const res = await cryptoPrice(req({ variant: "fifteen" }));
    expect(res.status).toBe(200);
  });

  it("🔴 未知 symbol → 400（名册来自实测，MSTR 一类没有行情的也在外）", async () => {
    for (const symbol of ["MSTR", "PEPE", "", "../../etc/passwd"]) {
      const res = await cryptoPrice(req({ symbol }));
      expect(res.status).toBe(400);
    }
    expect(fetchCryptoWindow).not.toHaveBeenCalled();
  });

  it("🔴 非 ISO 时间 → 400（挡任意字符串进上游 query）", async () => {
    for (const bad of ["not-a-date", "2026-07-21", "1784617200000", "'; DROP TABLE--"]) {
      expect((await cryptoPrice(req({ eventStartTime: bad }))).status).toBe(400);
      expect((await cryptoPrice(req({ endDate: bad }))).status).toBe(400);
    }
    expect(fetchCryptoWindow).not.toHaveBeenCalled();
  });

  it("symbol 大小写不敏感，但转发前归一为大写", async () => {
    const res = await cryptoPrice(req({ symbol: "btc" }));
    expect(res.status).toBe(200);
    expect(fetchCryptoWindow).toHaveBeenCalledWith(expect.objectContaining({ symbol: "BTC" }));
  });

  it("非 GET → 405", async () => {
    expect((await cryptoPrice(req({}, { method: "POST" }))).status).toBe(405);
  });
});

describe("GET /api/prediction/v1/crypto-price — 缓存分档", () => {
  it("已结算 = 终局事实 → 长缓存 + immutable", async () => {
    fetchCryptoWindow.mockResolvedValue(SETTLED_DTO);
    const res = await cryptoPrice(req());
    const cc = res.headers.get("cache-control")!;
    expect(cc).toContain("immutable");
    expect(cc).toContain("max-age=3600");
  });

  it("🔴 直播/未开始 → 短缓存，别让边缘缓存把刚落地的 openPrice 压住", async () => {
    const res = await cryptoPrice(req());
    const cc = res.headers.get("cache-control")!;
    expect(cc).not.toContain("immutable");
    expect(cc).toContain("max-age=5");
  });

  it("未开始（openPrice: null）同样走短缓存——它随时会翻成有值", async () => {
    fetchCryptoWindow.mockResolvedValue({
      openPrice: null,
      closePrice: null,
      completed: false,
      incomplete: true,
    });
    const res = await cryptoPrice(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=5");
  });
});

describe("GET /api/prediction/v1/crypto-price — 上游失败", () => {
  it("上游挂了 → 502（我们是代理方，不是调用方的错）", async () => {
    fetchCryptoWindow.mockRejectedValue(new Error("upstream down"));
    const res = await cryptoPrice(req());
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "upstream unavailable" });
  });
});
