// @vitest-environment node
/**
 * `/api/prediction/v1/updown/windows` —— 盯**参数白名单 + 不接受调用方传 slug 数组 + 缓存分档 +
 * 上游失败形状 + 线格式**（票 03，PRD B3~B6）。
 *
 * 缝顶在 **ACL 出口**（`vi.mock("@sigla/prediction/server")` stub 取数函数），**不顶 `fetch`**：
 * 上游 DTO 归一与 slug codec 各有自己的单测，这里测的是路由与守卫。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";

const ORIGIN = "https://sigla.pro";
/** 2026-07-28T03:07:00Z —— 锚窗（03:05~03:10）正在直播。 */
const NOW = Date.parse("2026-07-28T03:07:00Z");
const ANCHOR = "bnb-updown-5m-1785207900";

const fetchSeriesWindows = vi.hoisted(() => vi.fn());
vi.mock("@sigla/prediction/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/prediction/server")>();
  return { ...actual, fetchSeriesWindows };
});

const WINDOWS = {
  windows: [
    { slug: "bnb-updown-5m-1785207600", endMs: NOW - 120_000, outcome: "up", closed: true },
    { slug: ANCHOR, endMs: NOW + 180_000, outcome: null, closed: false },
  ],
};

function req(params: Partial<Record<string, string>> = {}, init?: { method?: string }): Request {
  const search = new URLSearchParams({ slug: ANCHOR, cadence: "5M", ...params });
  for (const [k, v] of Object.entries(params)) if (v === undefined) search.delete(k);
  const headers = new Headers({ "CF-Connecting-IP": `ip-${search.toString()}` });
  return new Request(`${ORIGIN}/api/prediction/v1/updown/windows?${search.toString()}`, {
    method: init?.method ?? "GET",
    headers,
  });
}

function windows(request: Request, nowMs = NOW): Promise<Response> {
  return Promise.resolve(createServerApp({ now: () => nowMs }).request(request, undefined, {}));
}

beforeEach(() => {
  fetchSeriesWindows.mockReset();
  fetchSeriesWindows.mockResolvedValue(WINDOWS);
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/prediction/v1/updown/windows —— 参数白名单", () => {
  it("合法参数 → 200 + 线格式清单", async () => {
    const res = await windows(req());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(WINDOWS);
  });

  it("🔴 非法 cadence（枚举外 / 没有窗口长度定义的 weekly）→ 400，上游一次都没被调", async () => {
    for (const cadence of ["weekly", "monthly", "hourly", "", "../etc"]) {
      expect((await windows(req({ cadence }))).status).toBe(400);
    }
    expect(fetchSeriesWindows).not.toHaveBeenCalled();
  });

  it("🔴 slug 解不开 → 400，上游一次都没被调", async () => {
    const tooLong = `${"a".repeat(200)}-updown-5m-1785207900`;
    for (const slug of ["", "btc-updown-5m", "not-a-slug", tooLong, "'; DROP TABLE--"]) {
      expect((await windows(req({ slug }))).status).toBe(400);
    }
    expect(fetchSeriesWindows).not.toHaveBeenCalled();
  });

  it("🔴 形状像但 cadence 对不上（5M 的 slug 报成 15M）→ 400 —— 放行会算出一串错位的死链", async () => {
    const res = await windows(req({ cadence: "15M" }));
    expect(res.status).toBe(400);
    expect(fetchSeriesWindows).not.toHaveBeenCalled();
  });

  it("缺参 → 400", async () => {
    expect((await windows(req({ slug: undefined }))).status).toBe(400);
    expect((await windows(req({ cadence: undefined }))).status).toBe(400);
    expect(fetchSeriesWindows).not.toHaveBeenCalled();
  });

  it("🔴 调用方传 slug 数组 / 多余参数 → 400（契约门严格入参），上游一次都不被调", async () => {
    const search = new URLSearchParams({ slug: ANCHOR, cadence: "5M" });
    search.append("slugs", "bnb-updown-5m-1700000000");
    const res = await windows(
      new Request(`${ORIGIN}/api/prediction/v1/updown/windows?${search.toString()}`, {
        headers: new Headers({ "CF-Connecting-IP": "ip-array" }),
      }),
    );

    expect(res.status).toBe(400);
    expect(fetchSeriesWindows).not.toHaveBeenCalled();
  });

  it("非 GET → 405", async () => {
    expect((await windows(req({}, { method: "POST" }))).status).toBe(405);
  });
});

describe("GET /api/prediction/v1/updown/windows —— 缓存分档", () => {
  it("锚含 live/未来窗 → 短缓存 + SWR（成员与胜负每分钟都在翻）", async () => {
    const cc = (await windows(req())).headers.get("cache-control")!;
    expect(cc).toContain("max-age=15");
    expect(cc).toContain("stale-while-revalidate");
  });

  it("锚窗整段已过去（连 +1 都已结束）→ 长缓存", async () => {
    // 锚窗 03:05~03:10；把时钟拨到 03:20 ⇒ 连 +1（03:15 收）都结束了。
    const cc = (await windows(req(), Date.parse("2026-07-28T03:20:00Z"))).headers.get(
      "cache-control",
    )!;
    expect(cc).toContain("max-age=3600");
  });

  it("🔴 刚过锚窗终点但 +1 还在直播 → 仍是短缓存（那一格随时会翻胜负）", async () => {
    const cc = (await windows(req(), Date.parse("2026-07-28T03:12:00Z"))).headers.get(
      "cache-control",
    )!;
    expect(cc).toContain("max-age=15");
  });
});

describe("GET /api/prediction/v1/updown/windows —— 上游失败", () => {
  it("上游挂了 → 502，形状与既有端点一致（壳据此整行不出现）", async () => {
    fetchSeriesWindows.mockRejectedValue(new Error("upstream down"));
    const res = await windows(req());
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "upstream unavailable" });
  });
});
