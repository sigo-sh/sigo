/**
 * 足球行 **SPREAD / TOTAL 跨 event 归组**（票 06）的闸。
 *
 * 命题分两层：
 * - **整条管道**（黑盒，从 `fetchSurfaceEvents` 打进去）：该发第二发的时候才发、参数形状对、兄弟的那两档
 *   真的出现在线格式与 game 卡上、被吸收方不重复出行、`total`/`hasMore` 口径不动、线格式一个字段都不加。
 * - **合并规则本身**（单测 `mergeSiblingLines`）：不变式下半「合并后画不出 game 行就整段退回」。
 *
 * ⚠️ 夹具是**三向盘足球**（票 04 的形态：每支一条 Yes/No 腿）——这正是唯一需要跨 event 归组的项目，
 * 也是「合并后 `kind` 从 `multi` 翻成 `unsupported`、卡仍要出」那条不变式**唯一驱动得到**的形态。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { projectPredictionCard } from "../../../domain/calculators/market/predictionCard";
import { fetchSurfaceCounts, fetchSurfaceEvents } from "../fetch/fetchSurface";
import type { GammaEventDto } from "./gammaDto";
import { mapGammaEvent } from "./mapGammaEvent";
import { mergeSiblingLines } from "./siblingGameMarkets";

const PARENT_ID = "773389";
const SIBLING_ID = "773524";

function market(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    conditionId: `${id}-cond`,
    groupItemTitle: null,
    outcomes: '["Yes", "No"]',
    clobTokenIds: `["${id}-y", "${id}-n"]`,
    outcomePrices: '["0.61", "0.39"]',
    closed: false,
    active: true,
    competitive: 0.9,
    volumeNum: 100,
    liquidityNum: 200,
    ...overrides,
  };
}

/** 三向盘的一支：`sportsMarketType` 是决胜盘，两侧却是 Yes/No、支名在 `groupItemTitle`（票 04）。 */
function leg(id: string, title: string): Record<string, unknown> {
  return market(id, { sportsMarketType: "moneyline", groupItemTitle: title });
}

function event(
  id: string,
  markets: Record<string, unknown>[],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    endDate: "2027-01-01T00:00:00Z",
    volume: 4000,
    volume24hr: 1000,
    liquidity: 500,
    tags: [
      { id: "t-sports", slug: "sports", label: "Sports" },
      { id: "t-games", slug: "games", label: "Games" },
    ],
    markets,
    ...overrides,
  };
}

/** 主行：三向盘足球，**自身一条 spread/total 都没有**（上游把它们放在兄弟 event）。 */
function soccerParent(): Record<string, unknown> {
  return event(
    PARENT_ID,
    [
      leg("ml-ars", "Arsenal"),
      leg("ml-draw", "Draw (Arsenal vs. Chelsea)"),
      leg("ml-che", "Chelsea"),
    ],
    {
      teams: [
        { name: "Arsenal", alias: "ARS", logo: "https://img/ars.png", color: "#EF0107" },
        { name: "Chelsea", alias: "CHE", logo: "https://img/che.png", color: "#034694" },
      ],
      live: false,
      ended: false,
      startTime: "2026-12-31T00:00:00Z",
    },
  );
}

/**
 * 兄弟 event（`-more-markets`）：两档白名单 + 两条**不许并回来**的档
 * （`total_corners` 白名单外；`moneyline` 会给三向盘的配对算法喂脏腿）。
 */
function soccerSibling(): Record<string, unknown> {
  return event(
    SIBLING_ID,
    [
      market("sib-spread", {
        sportsMarketType: "spreads",
        outcomes: '["Arsenal", "Chelsea"]',
        line: -1.5,
        competitive: 0.95,
      }),
      market("sib-total", {
        sportsMarketType: "totals",
        outcomes: '["Over", "Under"]',
        line: 3.5,
        competitive: 0.93,
      }),
      market("sib-corners", {
        sportsMarketType: "total_corners",
        outcomes: '["Over", "Under"]',
        line: 8.5,
      }),
      market("sib-ml", {
        sportsMarketType: "moneyline",
        outcomes: '["Arsenal", "Chelsea"]',
      }),
    ],
    { parentEventId: Number(PARENT_ID), slug: `slug-${PARENT_ID}-more-markets`, volume24hr: 10 },
  );
}

/** 记下每一发上游请求的 URL（第二发发没发、参数长什么样，都靠它判）。 */
let requested: string[] = [];

/**
 * fake gamma：网格那一发走 `/events/pagination`（`{data, pagination}`），
 * 跨 event 归组那一发走 `/events/keyset`（`{events, next_cursor}`）。
 */
function stubGamma(grid: Record<string, unknown>[], siblings: Record<string, unknown>[]): void {
  requested = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      requested.push(url);
      const body = url.includes("/events/keyset")
        ? { events: siblings, next_cursor: null }
        : { data: grid, pagination: { totalResults: grid.length } };
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
}

const keysetUrls = () => requested.filter((url) => url.includes("/events/keyset"));

afterEach(() => vi.unstubAllGlobals());

describe("足球跨 event 归组（票 06）", () => {
  it("🔴 前提：主行自己画不出 SPREAD/TOTAL 两列（否则下面的断言在量一条本来就有档的行）", () => {
    const before = projectPredictionCard(
      mapGammaEvent(soccerParent() as unknown as GammaEventDto)!,
    );
    expect(before?.kind).toBe("game");
    expect(before).toMatchObject({ spread: null, total: null });
    // 三向盘的三条 Yes/No 腿 ⇒ 合并前 `kind` 是 `multi`（合并后翻 `unsupported` 那条命题的前提）
    expect(mapGammaEvent(soccerParent() as unknown as GammaEventDto)?.kind).toBe("multi");
  });

  it("🔴 兄弟的 spread/total 合并进主行，SPREAD/TOTAL 两列真的印得出来", async () => {
    stubGamma([soccerParent()], [soccerSibling()]);
    const { events } = await fetchSurfaceEvents("sports");

    const shaped = events.find((e) => e.id === PARENT_ID)!;
    expect(shaped.markets?.map((m) => m.id)).toEqual([
      "ml-ars",
      "ml-draw",
      "ml-che",
      "sib-spread",
      "sib-total",
    ]);
    const card = projectPredictionCard(mapGammaEvent(shaped as GammaEventDto)!);
    expect(card?.kind).toBe("game");
    expect(card).toMatchObject({
      spread: [{ title: "ARS" }, { title: "CHE" }],
      total: [{ side: "over" }, { side: "under" }],
    });
    // 线值逐格落对（让分两侧取反、大小分两侧同线）
    const lines =
      card?.kind === "game"
        ? [...(card.spread ?? []), ...(card.total ?? [])].map((cell) => cell.line.toString())
        : [];
    expect(lines).toEqual(["-1.5", "1.5", "3.5", "3.5"]);
    // 三向盘的 Draw 与两队照旧（合并没有把决胜盘带歪）
    expect(card).toMatchObject({ outcomes: [{ title: "ARS" }, { title: "CHE" }] });
    expect(card?.kind === "game" ? card.draw : null).not.toBeNull();
  });

  it("🔴 只并白名单的那两档：兄弟的 `total_corners` 与 `moneyline` 一条都不许进来", async () => {
    stubGamma([soccerParent()], [soccerSibling()]);
    const { events } = await fetchSurfaceEvents("sports");

    const ids = events.find((e) => e.id === PARENT_ID)!.markets?.map((m) => m.id) ?? [];
    expect(ids).not.toContain("sib-corners");
    // 并进一条别的 event 的 moneyline 腿 = 给三向盘的按名配对喂脏数据（票 04 的坑）
    expect(ids).not.toContain("sib-ml");
  });

  it("🔴 合并后 `kind` 从 `multi` 翻成 `unsupported`，**卡仍要出**（投影排在 kind 分流之前）", async () => {
    stubGamma([soccerParent()], [soccerSibling()]);
    const { events } = await fetchSurfaceEvents("sports");

    const shaped = events.find((e) => e.id === PARENT_ID)! as GammaEventDto;
    expect(mapGammaEvent(shaped)?.kind).toBe("unsupported");
    expect(projectPredictionCard(mapGammaEvent(shaped)!)?.kind).toBe("game");
  });

  it("🔴 被吸收方不重复出行；`total`/`hasMore` 口径不动（仍是上游真值 + 「还发得出下一页吗」）", async () => {
    // 兄弟 event 也被同 tag 的窄查询捞进了工作集（ucl 档 top-100 里 75 行是派生子行）
    stubGamma([soccerParent(), soccerSibling()], [soccerSibling()]);
    const { events, total, hasMore } = await fetchSurfaceEvents("sports");

    expect(events.map((e) => e.id)).toEqual([PARENT_ID]);
    // `total` 仍是上游 `totalResults`（本票不碰它）——被吸收掉一行不等于库里少一行
    expect(total).toBe(2);
    expect(hasMore).toBe(true);
  });

  it("🔴 线格式一个字段都不加：`parentEventId` 是服务端自用的 join key，不上线", async () => {
    stubGamma([soccerParent(), soccerSibling()], [soccerSibling()]);
    const { events } = await fetchSurfaceEvents("sports");

    for (const shaped of events) expect(shaped).not.toHaveProperty("parentEventId");
  });

  it("🔴 第二发的参数形状：`parent_event_id` **重复参** + `include_children=true`（逗号串会 422）", async () => {
    const other = { ...soccerParent(), id: "999001", slug: "slug-999001" };
    stubGamma([soccerParent(), other], [soccerSibling()]);
    await fetchSurfaceEvents("sports");

    expect(keysetUrls()).toHaveLength(1);
    const search = new URL(keysetUrls()[0]!).searchParams;
    expect(search.getAll("parent_event_id")).toEqual([PARENT_ID, "999001"]);
    expect(search.get("include_children")).toBe("true");
    // 逗号串是 422 —— 断言「没拼成一个参」而不只是「getAll 长度对」
    expect(keysetUrls()[0]).not.toContain("%2C");
  });

  it("触发判据是数据判据：自带 spread/total 的行**零额外请求**", async () => {
    const selfSufficient = event(
      "mlb-1",
      [
        market("mlb-ml", {
          sportsMarketType: "moneyline",
          outcomes: '["Rays", "Rockies"]',
        }),
        market("mlb-spread", {
          sportsMarketType: "spreads",
          outcomes: '["Rays", "Rockies"]',
          line: -1.5,
        }),
      ],
      { teams: [{ name: "Rays" }, { name: "Rockies" }] },
    );
    stubGamma([selfSufficient], [soccerSibling()]);
    const { events } = await fetchSurfaceEvents("sports");

    expect(events.map((e) => e.id)).toEqual(["mlb-1"]);
    expect(keysetUrls()).toEqual([]);
  });

  it("触发判据是数据判据：画不出 game 行的普通盘**零额外请求**", async () => {
    const plain = event("plain", [market("plain-m")], { tags: [{ slug: "politics" }] });
    stubGamma([plain], [soccerSibling()]);
    await fetchSurfaceEvents("sports");

    expect(keysetUrls()).toEqual([]);
  });

  it("计数端点不发第二发（它的工作集只拿来过 `Live` 谓词，归组改不动那个判据）", async () => {
    stubGamma([soccerParent()], [soccerSibling()]);
    await fetchSurfaceCounts("sports");

    expect(requested.some((url) => url.includes("parent_event_id"))).toBe(false);
  });

  it("第二发挂了就照旧发（缺档降级，不把整个网格变成 502）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    requested = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: Request | string) => {
        const url = typeof input === "string" ? input : input.url;
        requested.push(url);
        if (url.includes("/events/keyset"))
          return Promise.resolve(new Response("", { status: 500 }));
        return Promise.resolve(
          new Response(
            JSON.stringify({ data: [soccerParent()], pagination: { totalResults: 1 } }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }),
    );

    const { events } = await fetchSurfaceEvents("sports");
    const card = projectPredictionCard(mapGammaEvent(events[0] as GammaEventDto)!);

    expect(card?.kind).toBe("game");
    // 两列退回 `—`（票 G3 的既有降级），卡片不消失
    expect(card).toMatchObject({ spread: null, total: null });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

/**
 * 不变式下半的单测：**合并后画不出 game 行就整段退回、被吸收方也不删**。
 *
 * 为什么它够得着（不是恒不触发的摆设）：第二发的参名一旦被上游改掉，**写错不报错**——findings/g9 §2 实测
 * 驼峰参名被静默忽略、回 100 条无关行。那批行里带 `parentEventId` 的会去认领工作集里同 id 的主行，而那些
 * 主行可能是**逐腿渲染的 `multi`**（合并即翻 `unsupported` ⇒ 整张卡消失，本仓复发五次的形态）。
 */
describe("不变式下半：合并后画不出 game 行就整段退回", () => {
  it("🔴 逐腿渲染的 `multi` 行认领到兄弟档：不合并、兄弟行也留着", () => {
    // 没有 `games` tag ⇒ 走 multi 卡逐腿渲染；合并 spread/total 会把它推成 `unsupported` ⇒ 卡片消失
    const multiRow = event(
      "42",
      [
        market("multi-a", { groupItemTitle: "Alice" }),
        market("multi-b", { groupItemTitle: "Bob" }),
      ],
      { tags: [{ slug: "politics" }] },
    ) as unknown as GammaEventDto;
    // 认领人：同一个兄弟 event，只是 `parentEventId` 指到了那条 multi 行上
    const claimant: GammaEventDto = {
      ...(soccerSibling() as unknown as GammaEventDto),
      parentEventId: 42,
    };

    expect(projectPredictionCard(mapGammaEvent(multiRow)!)?.kind).toBe("multi");
    const merged = mergeSiblingLines([multiRow], [claimant]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.markets?.map((m) => m.id)).toEqual(["multi-a", "multi-b"]);
    expect(projectPredictionCard(mapGammaEvent(merged[0]!)!)?.kind).toBe("multi");
  });

  it("合并成功那一支才删被吸收方（对照组：同一批数据挂到 game 行上就既并又删）", () => {
    const parent = soccerParent() as unknown as GammaEventDto;
    const sibling = soccerSibling() as unknown as GammaEventDto;

    const merged = mergeSiblingLines([parent, sibling], [sibling]);

    expect(merged.map((e) => e.id)).toEqual([PARENT_ID]);
    expect(merged[0]?.markets?.map((m) => m.id)).toContain("sib-spread");
  });
});
