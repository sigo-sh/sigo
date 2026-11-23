// @vitest-environment node
/**
 * `/api/market/v1/spot-market-caps` —— 盯**覆盖表投影 + 缓存头形状 + 上游失败形状 + key 头条件**。
 *
 * 这个端点是纯代理 + 投影，没有业务分支，故断言集中在三处会静默出错的地方：
 * 1. **值恒字符串**（SIGLA-429 D7）：壳侧要转 BigNumber，线上飘出 number 会让精度在 JSON 里就丢。
 * 2. **缓存头必须能被 `edgeCache` 收**（`public` + 无 `Vary`），否则 1h 缓存整条白写。
 * 3. **上游炸了必须 502 且不可缓存**——502 被钉进边缘缓存 = 这个 colo 上一小时都没有覆盖值。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { spotMarketCapsEndpoint } from "@sigla/spot/contract";

import { createServerApp } from "../../app";

const ORIGIN = "https://sigla.pro";
const NOW = 1_784_617_200_000;
const PATH = "/api/market/v1/spot-market-caps";

let ipSeq = 0;

/** 打一次端点。每发换一个 IP——限流是 per-isolate 模块级状态，同文件内会互相污染。 */
function request(
  init: { method?: string } = {},
  env: Record<string, string> = {},
): Promise<Response> {
  ipSeq += 1;
  const headers = new Headers({ "CF-Connecting-IP": `10.0.0.${ipSeq}` });
  return Promise.resolve(
    createServerApp({ now: () => NOW }).request(
      new Request(`${ORIGIN}${PATH}`, { method: init.method ?? "GET", headers }),
      undefined,
      env,
    ),
  );
}

/** CoinGecko `simple/price` 的真实响应形状（含一条缺 `usd_market_cap` 的条目）。 */
const UPSTREAM_BODY = {
  bitcoin: { usd: 78_000, usd_market_cap: 1_558_854_578_413.7 },
  ethereum: { usd: 2_400, usd_market_cap: 289_000_000_000 },
  "pump-fun": { usd: 0.003, usd_market_cap: 1_060_000_000 },
  // 上游偶尔只回价格不回市值 —— 这一条必须被丢弃，而不是写成 0。
  bonk: { usd: 0.000_01 },
  // 名单外的 id 即便上游多回也不该出现在我方响应里。
  dogecoin: { usd: 0.1, usd_market_cap: 15_000_000_000 },
};

function stubUpstream(body: unknown, init: { status?: number } = {}): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status: init.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  ipSeq = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("契约样例驱动（ADR-0319 §1）", () => {
  it.each(spotMarketCapsEndpoint.examples)(
    "样例 $name：请求打得进路由，响应合契约",
    async (example) => {
      expect(spotMarketCapsEndpoint.request.safeParse(example.request).success).toBe(true);
      stubUpstream(UPSTREAM_BODY);

      const res = await request();

      expect(res.status).toBe(spotMarketCapsEndpoint.status);
      expect(spotMarketCapsEndpoint.response.safeParse(await res.json()).success).toBe(true);
    },
  );
});

describe("GET /api/market/v1/spot-market-caps — 成功路径", () => {
  it("按 base symbol 返回覆盖表，值恒字符串（缺 usd_market_cap 与名单外 id 一律丢弃）", async () => {
    stubUpstream(UPSTREAM_BODY);

    const res = await request();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      marketCaps: {
        BTC: "1558854578413.7",
        ETH: "289000000000",
        PUMP: "1060000000",
      },
    });
  });

  it("上游只带 13 个名单 id、且要 usd 市值", async () => {
    const fetchMock = stubUpstream(UPSTREAM_BODY);

    await request();

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe("https://api.coingecko.com/api/v3/simple/price");
    expect(url.searchParams.get("ids")?.split(",")).toEqual([
      "bitcoin",
      "ethereum",
      "solana",
      "fartcoin",
      "pump-fun",
      "bonk",
      "plasma",
      "doublezero",
      "monad",
      "ethena",
      "zcash",
      "avalanche-2",
      "the-black-bull",
    ]);
    expect(url.searchParams.get("vs_currencies")).toBe("usd");
    expect(url.searchParams.get("include_market_cap")).toBe("true");
  });

  it("缓存头能被 edgeCache 收下：public + max-age=3600，且不带 Vary", async () => {
    stubUpstream(UPSTREAM_BODY);

    const res = await request();

    expect(res.headers.get("cache-control")).toContain("public");
    expect(res.headers.get("cache-control")).toContain("max-age=3600");
    expect(res.headers.get("cache-control")).toContain("stale-while-revalidate=");
    expect(res.headers.get("vary")).toBeNull();
  });

  it("必发具描述性 User-Agent —— 缺了 CoinGecko 一律 403（2026-09-06 实测）", async () => {
    const fetchMock = stubUpstream(UPSTREAM_BODY);

    await request();

    const headers = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers);
    expect(headers.get("user-agent")).toBe("Sigla/1.0 (+https://sigla.pro)");
  });

  it("零身份：不读 Authorization / cookie，也不把它们透给上游", async () => {
    const fetchMock = stubUpstream(UPSTREAM_BODY);

    const res = await createServerApp({ now: () => NOW }).request(
      new Request(`${ORIGIN}${PATH}`, {
        headers: {
          "CF-Connecting-IP": "10.0.9.9",
          Authorization: "Bearer nope",
          Cookie: "session=nope",
        },
      }),
      undefined,
      {},
    );

    expect(res.status).toBe(200);
    const upstreamHeaders = new Headers(
      (fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers,
    );
    expect(upstreamHeaders.get("authorization")).toBeNull();
    expect(upstreamHeaders.get("cookie")).toBeNull();
  });
});

describe("GET /api/market/v1/spot-market-caps — API key 是可选的（D1 keyless 优先）", () => {
  it("未配 COINGECKO_API_KEY → 不发 key 头", async () => {
    const fetchMock = stubUpstream(UPSTREAM_BODY);

    await request();

    const headers = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers);
    expect(headers.has("x-cg-demo-api-key")).toBe(false);
  });

  it("配了 COINGECKO_API_KEY → 发 x-cg-demo-api-key", async () => {
    const fetchMock = stubUpstream(UPSTREAM_BODY);

    await request({}, { COINGECKO_API_KEY: "cg-demo-key" });

    const headers = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers);
    expect(headers.get("x-cg-demo-api-key")).toBe("cg-demo-key");
  });
});

describe("GET /api/market/v1/spot-market-caps — 失败与方法", () => {
  it("上游 500 → 我方 502，且该响应不可缓存（无 public）", async () => {
    stubUpstream({ error: "boom" }, { status: 500 });

    const res = await request();

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "upstream unavailable" });
    expect(res.headers.get("cache-control") ?? "").not.toContain("public");
  });

  it("上游 JSON 解析失败 → 502", async () => {
    stubUpstream("<html>rate limited</html>");

    const res = await request();

    expect(res.status).toBe(502);
  });

  it("上游整个抛（超时 / 网络错）→ 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("timeout"))),
    );

    const res = await request();

    expect(res.status).toBe(502);
  });

  it("上游 200 但一条市值都没有 → 200 + 空表（壳侧自然回落自算值）", async () => {
    stubUpstream({ bonk: { usd: 0.000_01 } });

    const res = await request();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ marketCaps: {} });
  });

  it("方法不符 → 405（不是 Hono 默认的 404）", async () => {
    stubUpstream(UPSTREAM_BODY);

    const res = await request({ method: "POST" });

    expect(res.status).toBe(405);
    await expect(res.json()).resolves.toEqual({ error: "METHOD_NOT_ALLOWED" });
  });
});
