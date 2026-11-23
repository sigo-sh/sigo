/**
 * fetchSeriesWindows —— **查询形状**（slug 数组参由服务端自己算）+ **线格式裁到四字段**。
 *
 * 这一层测的是 ACL 出口本身：slug 集合从哪来（🔴 绝不从调用方来 = 不做开放转发器）、
 * 上游 6.7 KB/条的肥 event 有没有真的被裁到四字段（漏裁没有红灯，只有下行字节悄悄涨 100×）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSeriesWindows } from "./fetchSeriesWindows";

/** 票 01 实测的真实 5M 锚（后缀 = 窗口起点 epoch 秒）。 */
const ANCHOR = "bnb-updown-5m-1785207900";
const NOW = Date.parse("2026-07-28T03:07:00Z");

/** 上游 event 的肥形状：四字段之外还有几十个零消费者字段（`description` 单条就上千字节）。 */
function fatEvent(slug: string, endDate: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `evt-${slug}`,
    slug,
    title: `BNB Up or Down — ${slug}`,
    endDate,
    closed: false,
    volume: 1234,
    liquidity: 567,
    description: "x".repeat(2000),
    tags: [{ id: "t", slug: "5M", label: "5M" }],
    markets: [
      {
        id: `m-${slug}`,
        conditionId: `0x${slug}`,
        outcomes: '["Up", "Down"]',
        outcomePrices: '["0.58", "0.42"]',
        clobTokenIds: '["1", "2"]',
        closed: false,
        active: true,
      },
    ],
    ...overrides,
  };
}

/** stub 全局 fetch：记录 URL，回给定事件数组。 */
function stubGamma(events: readonly Record<string, unknown>[]): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      urls.push(typeof input === "string" ? input : input.url);
      return Promise.resolve(
        new Response(JSON.stringify(events), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchSeriesWindows —— 查询形状", () => {
  it("🔴 slug 数组由服务端按锚算出：±12 共 25 个，一发（gamma 上限 100，不拆发）", async () => {
    const urls = stubGamma([]);
    await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "5M", nowMs: NOW });

    expect(urls).toHaveLength(1);
    const slugs = new URL(urls[0]!).searchParams.getAll("slug");
    expect(slugs).toHaveLength(25);
    expect(slugs[0]).toBe("bnb-updown-5m-1785204300"); // −12 × 5min
    expect(slugs[12]).toBe(ANCHOR);
    expect(slugs[24]).toBe("bnb-updown-5m-1785211500"); // +12 × 5min
  });

  it("锚解不开（形状/档对不上）→ 空清单，且**上游一次都没被调**", async () => {
    const urls = stubGamma([fatEvent(ANCHOR, "2026-07-28T03:10:00Z")]);
    const res = await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "15M", nowMs: NOW });

    expect(res.windows).toEqual([]);
    expect(urls).toHaveLength(0);
  });
});

describe("fetchSeriesWindows —— 线格式", () => {
  it("🔴 只剩四个字段（slug/endMs/outcome/closed），肥字段一个不透传", async () => {
    stubGamma([fatEvent(ANCHOR, "2026-07-28T03:10:00Z")]);
    const res = await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "5M", nowMs: NOW });

    expect(res.windows).toEqual([
      { slug: ANCHOR, endMs: Date.parse("2026-07-28T03:10:00Z"), outcome: null, closed: false },
    ]);
    expect(Object.keys(res.windows[0]!)).toEqual(["slug", "endMs", "outcome", "closed"]);
  });

  it("已结算窗带上胜负（outcomePrices 1/0 = Up），零额外请求", async () => {
    stubGamma([
      fatEvent("bnb-updown-5m-1785207600", "2026-07-28T03:05:00Z", {
        closed: true,
        markets: [{ id: "m", outcomes: '["Up", "Down"]', outcomePrices: '["1", "0"]' }],
      }),
    ]);
    const res = await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "5M", nowMs: NOW });
    expect(res.windows[0]).toMatchObject({ outcome: "up", closed: true });
  });

  it("`endDate` 缺失/非法的行整条丢弃（没有 endMs 就排不进时间轴、也标不出标签）", async () => {
    stubGamma([
      fatEvent("bnb-updown-5m-1785207600", "not-a-date"),
      fatEvent(ANCHOR, "2026-07-28T03:10:00Z"),
    ]);
    const res = await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "5M", nowMs: NOW });
    expect(res.windows.map((w) => w.slug)).toEqual([ANCHOR]);
  });

  it("按 endMs 归位（不信上游顺序）", async () => {
    stubGamma([
      fatEvent(ANCHOR, "2026-07-28T03:10:00Z"),
      fatEvent("bnb-updown-5m-1785207600", "2026-07-28T03:05:00Z"),
      fatEvent("bnb-updown-5m-1785208200", "2026-07-28T03:15:00Z"),
    ]);
    const res = await fetchSeriesWindows({ anchorSlug: ANCHOR, cadence: "5M", nowMs: NOW });
    expect(res.windows.map((w) => w.slug)).toEqual([
      "bnb-updown-5m-1785207600",
      ANCHOR,
      "bnb-updown-5m-1785208200",
    ]);
  });
});
