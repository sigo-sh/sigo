/**
 * 🔴 **环闭合不变式**（票 13 · PRD H2）：**行卡上点得到的每一格，在详情页上都必须找得到**。
 *
 * 「点得到的格子点进去是 `Market not found.` / 是另一条线」这个形态在本仓复发过五次，而三档赔率格
 * 把风险推到了最高：那两列的数据**来自另一个 event**（足球兄弟 `-more-markets`，票 06），而两面走的是
 * **两条完全不同的取数路径**：
 *
 * | | 取数 | markets 怎么来 |
 * |---|---|---|
 * | 行卡（浏览面） | BFF `fetchSurfaceEvents` | 跨 event 归组并入 → 线格式白名单裁剪 → `shapeEventDto` 下发 |
 * | 详情页 | 壳直连 gamma `fetchEventBySlug` | 本 event 全量 → **票 13 起**同一发跨 event 归组 |
 *
 * 🔴 **这条闸不能降到 unit**（票面 AC 的原话）：真风险正是「两条路径**取到的 `markets` 不一样**」，
 * 而 unit 测喂同一份内存 DTO 给两个投影 = 把那个差异**抹平在测试夹具里**，闸在真出事那天恰好是绿的。
 * ∴ 本文件从**两条管道各自的入口函数**打进去（`fetchSurfaceEvents` / `fetchEventBySlug`），中间的
 * 归组、裁剪、映射、投影全部真跑，只把最外层的 `fetch` 换成同一份**录制的**上游响应
 * （`__fixtures__/soccerSiblingJoinRecording`）。
 *
 * ⚠️ 两条链**共用同一份录制**是命题成立的前提：喂两份夹具的话，「两面看到的 markets 一样」就成了
 * 夹具作者的选择，而不是代码的性质。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  projectDetailView,
  type DetailOutcomeRow,
} from "../../domain/calculators/market/eventDetail";
import {
  projectPredictionCard,
  type GamePredictionCardView,
} from "../../domain/calculators/market/predictionCard";
import type { PredictionEvent } from "../../domain/entities/PredictionEvent";
import {
  SOCCER_PARENT_EVENT,
  SOCCER_SIBLING_KEYSET_ROWS,
} from "./__fixtures__/soccerSiblingJoinRecording";
import { fetchEventBySlug } from "./fetch/fetchEventBySlug";
import { fetchSurfaceEvents } from "./fetch/fetchSurface";
import type { GammaEventDto } from "./map/gammaDto";
import { mapGammaEvent } from "./map/mapGammaEvent";

const PARENT_SLUG = "ucl-cel-lin2-2026-08-19";

/**
 * 同一份录制喂给**两条路径各自的上游形状**：
 * - `/events?slug=` → 详情页那发（0/1 项数组）；
 * - `/events/pagination` → 浏览面网格那发（`{data, pagination}`）；
 * - `/events/keyset` → **两条路径共用的**跨 event 归组那发（`{events, next_cursor}`）。
 */
function stubRecordedGamma(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      const body = url.includes("/events/keyset")
        ? { events: SOCCER_SIBLING_KEYSET_ROWS, next_cursor: null }
        : url.includes("/events/pagination")
          ? { data: [SOCCER_PARENT_EVENT], pagination: { totalResults: 1 } }
          : [SOCCER_PARENT_EVENT];
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
}

/** 录制里 `clobTokenId → 它所属的 market id`（**从上游原始 DTO 建**，不从任何一条被测链上取）。 */
function recordedTokenOwners(): ReadonlyMap<string, string> {
  const owners = new Map<string, string>();
  for (const event of [SOCCER_PARENT_EVENT, ...SOCCER_SIBLING_KEYSET_ROWS]) {
    for (const market of (event["markets"] ?? []) as Record<string, unknown>[]) {
      const ids = JSON.parse(String(market["clobTokenIds"] ?? "[]")) as string[];
      for (const id of ids) owners.set(id, String(market["id"]));
    }
  }
  return owners;
}

/** 行卡上**每一个可点的赔率格**（三向盘 = ML 三格 + SPREAD 两格 + TOTAL 两格）。 */
function cardCellTokens(card: GamePredictionCardView): readonly string[] {
  return [
    ...card.outcomes.map((side) => side.tokenId),
    ...(card.draw ? [card.draw.tokenId] : []),
    ...(card.spread ?? []).map((side) => side.tokenId),
    ...(card.total ?? []).map((side) => side.tokenId),
  ];
}

/** 走**浏览面那条管道**（BFF 取数 → 线格式 → 客户端复原 → 卡片投影）拿到这一行的 game 卡。 */
async function browseRowCard(): Promise<GamePredictionCardView> {
  const { events } = await fetchSurfaceEvents("sports");
  const wire = events.find((event) => event.slug === PARENT_SLUG);
  const card = projectPredictionCard(mapGammaEvent(wire as GammaEventDto)!);
  if (card?.kind !== "game") throw new Error("录制的这一行没渲成 game 行 —— 夹具或投影出问题了");
  return card;
}

/** 走**详情页那条管道**（壳直连 gamma → 详情投影）拿到 outcome 行集。 */
async function detailOutcomes(): Promise<readonly DetailOutcomeRow[]> {
  const event = await fetchEventBySlug({ slug: PARENT_SLUG });
  const detail = event ? projectDetailView(event) : null;
  if (detail === null || detail.kind !== "game") throw new Error("详情页没渲成 game 视图");
  return detail.outcomes;
}

afterEach(() => vi.unstubAllGlobals());

describe("环闭合：行卡的每一格在详情页都找得到（票 13）", () => {
  it("🔴 前提：这一行的 SPREAD/TOTAL **确实来自兄弟 event**（否则下面全在量一条自带三档的行）", () => {
    const parentOnly = mapGammaEvent(SOCCER_PARENT_EVENT as unknown as GammaEventDto);
    const card = projectPredictionCard(parentOnly as PredictionEvent);
    expect(card?.kind).toBe("game");
    // 只有本 event 的 markets 时两列是空的 —— 两条路径都必须靠那一发 `parent_event_id` 才画得出来
    expect(card).toMatchObject({ spread: null, total: null });
    // 而兄弟行里真的有白名单档（`-more-markets`），且**不止它一个兄弟**（另外五个都是白名单外的派生盘）
    expect(SOCCER_SIBLING_KEYSET_ROWS.length).toBeGreaterThan(2);
  });

  it("🔴 行卡六格（三向盘 = 七格）的 marketId **逐个**落在详情页 outcomes 里", async () => {
    stubRecordedGamma();
    const card = await browseRowCard();
    const outcomes = await detailOutcomes();

    const owners = recordedTokenOwners();
    const cells = cardCellTokens(card);
    // 前提：三档都画得出来（缺档的格子不是链接、不参与本命题 ⇒ 全缺时下面恒绿）
    expect(cells).toHaveLength(7);

    const rowsByMarketId = new Map(outcomes.map((row) => [row.marketId, row]));
    for (const tokenId of cells) {
      const marketId = owners.get(tokenId);
      expect(marketId, `行卡的 token ${tokenId} 在录制里找不到所属 market`).toBeDefined();
      const row = rowsByMarketId.get(marketId!);
      expect(row, `行卡这一格的 market ${marketId} 不在详情页 outcomes 里`).toBeDefined();
      // 更严一档：不止「那个 market 在」，而是**点的那一侧**也真的是该行的一侧（下单侧不许漂）
      expect([row!.yes.tokenId, row!.no.tokenId]).toContain(tokenId);
    }
  });

  it("🔴 反向：详情页不补那一发时，SPREAD/TOTAL 两档的格子在详情页里**根本不存在**（闸不是恒绿的）", async () => {
    stubRecordedGamma();
    const card = await browseRowCard();
    // 票 13 之前的详情页 = 只拿本 event、不归组
    const withoutJoin = projectDetailView(
      mapGammaEvent(SOCCER_PARENT_EVENT as unknown as GammaEventDto)!,
    );
    const marketIds = new Set(
      withoutJoin && withoutJoin.kind !== "updown"
        ? withoutJoin.outcomes.map((row) => row.marketId)
        : [],
    );

    const owners = recordedTokenOwners();
    const missing = cardCellTokens(card).filter((token) => !marketIds.has(owners.get(token)!));
    // 让分两格 + 大小分两格 —— 正是票 13 要补的那两档
    expect(missing).toHaveLength(4);
  });

  it("🔴 详情页那一发只在**足球那种行**上发得出来：自带三档的行零额外请求", async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        requested.push(typeof input === "string" ? input : input.url);
        return Promise.resolve(
          // 自带 spread/total 的赛盘（MLB 形态）：`needsSiblingLines` 第二道判据当场出局
          new Response(JSON.stringify([selfSufficientGameEvent()]), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );

    const event = await fetchEventBySlug({ slug: "mlb-self-sufficient" });

    expect(requested.filter((url) => url.includes("/events/keyset"))).toHaveLength(0);
    // 🔴 **钉住是哪道判据把它挡下的**：`needsSiblingLines` 有三个出口，只断言「零请求」的话，夹具哪天
    // 漂成「画不出 game 行」（第三道出局）照样零请求、照样绿，而它证的就不再是「MLB 形态不补发」了。
    expect(projectPredictionCard(event as PredictionEvent)).toMatchObject({
      kind: "game",
      spread: expect.anything(),
      total: expect.anything(),
    });
  });

  it("🔴 那一发失败 ⇒ **降级**成只有 MONEYLINE 组，⛔ 不抛（详情页不许因为它多一个 502 源）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        const url = typeof input === "string" ? input : input.url;
        // 归组那一发挂掉；slug 那发照常
        if (url.includes("/events/keyset")) {
          return Promise.resolve(new Response("upstream unavailable", { status: 502 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify([SOCCER_PARENT_EVENT]), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );
    // 降级路径本身会 warn 一条（是设计，不是噪音）——静音它，别让这条闸把 CI 输出刷花
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const event = await fetchEventBySlug({ slug: PARENT_SLUG });
    const detail = event ? projectDetailView(event) : null;

    // 页面照渲：ML 三条腿都在，只是那两档没有（= 票 13 之前的样子，不是错误态）
    expect(detail?.kind).toBe("game");
    expect(
      detail && detail.kind !== "updown"
        ? detail.outcomes.map((row) => row.tier?.tier ?? null)
        : null,
    ).toEqual([null, null, null]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

/** 两列全在自己 `markets` 里的赛盘（MLB / 网球 / 电竞的实测形态）——它一发都不该多发。 */
function selfSufficientGameEvent(): Record<string, unknown> {
  const market = (id: string, type: string, outcomes: string, line?: number) => ({
    id,
    conditionId: `${id}-cond`,
    outcomes,
    clobTokenIds: `["${id}-a", "${id}-b"]`,
    outcomePrices: '["0.55", "0.45"]',
    closed: false,
    active: true,
    sportsMarketType: type,
    ...(line === undefined ? {} : { line }),
  });
  return {
    id: "mlb-self-sufficient",
    slug: "mlb-self-sufficient",
    title: "Rays vs Rockies",
    endDate: "2099-01-01T00:00:00Z",
    tags: [
      { id: "1", slug: "sports", label: "Sports" },
      { id: "2", slug: "games", label: "Games" },
    ],
    teams: [{ name: "Rays" }, { name: "Rockies" }],
    markets: [
      market("mlb-ml", "moneyline", '["Rays", "Rockies"]'),
      market("mlb-spread", "spreads", '["Rays", "Rockies"]', -1.5),
      market("mlb-total", "totals", '["Over", "Under"]', 8.5),
    ],
  };
}
