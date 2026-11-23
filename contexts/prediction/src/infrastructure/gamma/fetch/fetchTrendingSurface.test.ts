/**
 * fetchTrendingSurface —— Trending 收进 BFF 的**搬运保真性**（ADR-0085 D3）。
 *
 * 🔴 crux 是票面钉死的**机器可判命题**：同一批上游 DTO，**新旧两条路产出的 `PredictionEvent[]` 深度
 * 相等（含顺序）**。这里的「旧路」= 浏览器直连 Gamma 后把**原始 DTO** 直接喂 `mapGammaEvent`
 * ——本票是纯搬运 + 裁剪，故基线取得比 ADR-0085 D1（票 11）那条更强：那条只能比「新旧两条**线格式**」，
 * 本条比的是「与**原始 DTO** 相等」。
 *
 * ⚠️ 正因为基线更强，样本必须带上 `seriesSlug` / `live` / `ended` / `startTime` 这四个
 * **event 层曾经漏裁**的字段（ADR-0085 D3 补进线格式）。`seriesSlug` 尤其不是形式主义：
 * `PredictionEvent.asset` 的三级解析链靠它认 HYPE 的 updown 事件（那类事件不带任何 coin tag，ADR-0079），
 * 漏了它 = 卡片静默退回冗长原始 title、无任何红灯。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GammaEventDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { fetchTrendingSurface } from "./fetchTrendingSurface";

/** 上游 market 的真实肥形状（9 个声明字段 + 一堆零消费者字段）。 */
function fatMarket(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    conditionId: `${id}-cond`,
    groupItemTitle: null,
    outcomes: '["Yes", "No"]',
    clobTokenIds: `["${id}-y", "${id}-n"]`,
    outcomePrices: '["0.61", "0.39"]',
    closed: false,
    active: true,
    // ↓ 零消费者
    description: "x".repeat(1432),
    question: `Will ${id} happen?`,
    slug: `market-${id}`,
    image: `https://img/${id}-m.png`,
    volumeNum: 123.45,
    ...overrides,
  };
}

function fatEvent(
  id: string,
  markets: Record<string, unknown>[],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    image: `https://img/${id}.png`,
    icon: `https://img/${id}-icon.png`,
    endDate: "2027-01-01T00:00:00Z",
    volume: 4000,
    volume24hr: 1000,
    liquidity: 500,
    negRisk: false,
    tags: [{ id: "t-politics", slug: "politics", label: "Politics" }],
    description: "y".repeat(900),
    commentCount: 42,
    markets,
    ...overrides,
  };
}

/**
 * Trending 池的真实混合形态：binary · **HYPE updown（无 coin tag、只有 `seriesSlug`）** ·
 * game（live 三字段齐）。后两类正是「event 层漏裁」会静默劣化的那两类。
 */
function sampleEvents(): Record<string, unknown>[] {
  const binary = fatEvent("binary", [fatMarket("binary-m")], { volume24hr: 900 });
  const hypeUpDown = fatEvent(
    "hype-updown",
    [fatMarket("hype-m", { outcomes: '["Up", "Down"]' })],
    {
      // 🔴 无任何 coin tag —— 只有 seriesSlug 认得出这是 HYPE（ADR-0079 实测形态）。
      tags: [{ id: "t-updown", slug: "up-or-down", label: "Up or Down" }],
      seriesSlug: "hype-up-or-down-5m",
      slug: "hyperliquid-up-or-down-july-20-1020am",
      volume24hr: 800,
    },
  );
  const game = fatEvent(
    "game",
    [
      fatMarket("game-ml", {
        outcomes: '["Lakers", "Celtics"]',
        sportsMarketType: "moneyline",
      }),
      fatMarket("game-total", { sportsMarketType: "totals" }),
    ],
    { live: true, ended: false, startTime: "2026-12-31T00:00:00Z", volume24hr: 700 },
  );
  return [binary, hypeUpDown, game];
}

/**
 * stub 全局 fetch：记录 URL，回给定事件数组——**包在 keyset 的信封里**（`/events/keyset` 回
 * `{events, next_cursor}` 而非裸数组，票 07 实测）。
 *
 * ⚠️ **只喂成交量层**（`order=volume24hr` 那发），精选层一律回空：本文件量的是线格式保真，两发都回
 * 同一批事件会让去重把成交量层整个吃掉（ADR-0087 D6），断言当场变成在测一个不存在的形态。
 * 精选层自己的断言在 `predictionRoutes.test.ts`（那一层才有两发的完整分派）。
 */
function stubGamma(events: Record<string, unknown>[]): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      urls.push(url);
      const isFeatured = new URL(url).searchParams.get("order") === "featuredOrder";
      return Promise.resolve(
        new Response(JSON.stringify({ events: isFeatured ? [] : events, next_cursor: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return urls;
}

/** 被打的 URL 里成交量层那发（两发并行 ⇒ 到达序不承诺）。 */
function volumeCalls(urls: readonly string[]): string[] {
  return urls.filter((u) => new URL(u).searchParams.get("order") === "volume24hr");
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchTrendingSurface —— 上游查询口径", () => {
  it("成交量层：order/ascending/closed/limit（`active=` 已随 ADR-0087 D10 删掉）", async () => {
    const urls = stubGamma([]);
    await fetchTrendingSurface();

    expect(volumeCalls(urls)).toHaveLength(1);
    // 端点是 keyset，不是那条已过 sunset 的 `/events`（票 07）。
    expect(new URL(urls[0]!).pathname).toBe("/events/keyset");
    const q = new URL(volumeCalls(urls)[0]!).searchParams;
    expect(q.get("order")).toBe("volume24hr");
    expect(q.get("ascending")).toBe("false");
    expect(q.get("closed")).toBe("false");
    expect(q.get("limit")).toBe("100");
    // 实测 `active=true` / `false` / 不传三者返回逐字相同的结果（Gamma 静默吞未知参数）⇒ 死参数。
    expect(q.has("active")).toBe(false);
    // 死管线拔掉后端点不认分类过滤 —— 查询里绝不该冒出 tag_slug。
    expect(q.has("tag_slug")).toBe(false);
  });

  it("🔴 信封里没有 `events` 数组 → 抛（keyset 改形状不许静默退化成一张空 Trending）", async () => {
    // 迁到 keyset 前，非数组的响应体会在 `dtos.map` 上炸 → 路由 502；`?? []` 会把同一件事变成
    // 200 + 空池 + 空 Hot topics，而壳把空榜读成「整栏不渲、横幅满宽」= 一张看着挺正常的空页。
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ data: [], next_cursor: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      ),
    );
    await expect(fetchTrendingSurface()).rejects.toThrow();
  });

  it("上游挂 → 抛（调用方路由据此转 502，而不是回一份空 Trending）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("boom", { status: 503 }))),
    );
    await expect(fetchTrendingSurface()).rejects.toThrow();
  });
});

describe("fetchTrendingSurface —— 线格式保真（ADR-0085 D3）", () => {
  /**
   * 剔掉 `BrowseWireDroppedKeys`（`series` / `commentCount`）——它们只服务详情页 Discussion，
   * 而详情页走 `fetchEventBySlug` **直连 Gamma**、根本不经本线格式（ADR-0088 D2 + 票 10）。
   *
   * 从**输入侧**剔而不是把产物拆开比：拆产物会把两边都退化成 plain object，`toStrictEqual`
   * 那半边的原型检查就一起没了。这里两边仍是真 `PredictionEvent`，只是喂进去的 DTO 同样窄。
   */
  const withoutDroppedKeys = ({
    series: _series,
    commentCount: _commentCount,
    ...rest
  }: Record<string, unknown>) => rest;

  it("🔴 无损：新（BFF 线格式）与旧（浏览器直连原始 DTO）过完 mapGammaEvent 后深度相等", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchTrendingSurface();

    expect(events).toHaveLength(raw.length);
    for (const [i, shaped] of events.entries()) {
      const oldPath = mapGammaEvent(withoutDroppedKeys(raw[i]!) as unknown as GammaEventDto);
      expect(mapGammaEvent(shaped as GammaEventDto)).toStrictEqual(oldPath);
    }
  });

  it("🔴 评论流两字段刻意不上线 ⇒ 浏览面复原出的 event 挂不上评论流（代价写死在这里）", async () => {
    const raw = sampleEvents().map((e) => ({
      ...e,
      series: [{ id: "10684", commentCount: 95_699 }],
    }));
    stubGamma(raw);
    const { events } = await fetchTrendingSurface();

    const eventKeys = new Set(events.flatMap(Object.keys));
    expect(eventKeys.has("series")).toBe(false);
    expect(eventKeys.has("commentCount")).toBe(false);
    // 哪天列表卡真要评论数徽章：把这两个键从 `BrowseWireDroppedKeys` 挪回 `shapeEventDto`，
    // 别在壳里另找数据源。
    const restored = mapGammaEvent(events[0] as GammaEventDto)!;
    expect(restored.seriesId).toBeNull();
    expect(restored.commentCount).toBe(0);
  });

  it("🔴 顺序不许被服务端打乱（`order=volume24hr` 的序就是网格的序）", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchTrendingSurface();

    expect(events.map((e) => e.id)).toEqual(raw.map((r) => r["id"]));
  });

  it("seriesSlug 上线：HYPE updown 事件的 ticker 派生活着（它不带任何 coin tag）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchTrendingSurface();

    const hype = events.find((e) => e.id === "hype-updown")!;
    expect(hype.seriesSlug).toBe("hype-up-or-down-5m");
    expect(mapGammaEvent(hype as GammaEventDto)?.coinTicker).toBe("HYPE");
  });

  it("live 三字段上线：赛事的 live 判据分量原样复原", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchTrendingSurface();

    const game = mapGammaEvent(events.find((e) => e.id === "game") as GammaEventDto)!;
    expect(game.live).toBe(true);
    expect(game.ended).toBe(false);
    expect(game.startTimeIso).toBe("2026-12-31T00:00:00Z");
  });

  it("🔴 反向断言：零消费者字段（`description` 等）不上线，且 market 不截行", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchTrendingSurface();

    const eventKeys = new Set(events.flatMap(Object.keys));
    expect(eventKeys.has("description")).toBe(false);
    expect(eventKeys.has("commentCount")).toBe(false);
    const marketKeys = new Set(events.flatMap((e) => (e.markets ?? []).flatMap(Object.keys)));
    expect(marketKeys.has("description")).toBe(false);
    expect(marketKeys.has("question")).toBe(false);
    for (const [i, shaped] of events.entries()) {
      expect(shaped.markets).toHaveLength((raw[i]!["markets"] as unknown[]).length);
    }
  });
});
