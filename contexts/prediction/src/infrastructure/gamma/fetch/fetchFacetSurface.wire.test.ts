/**
 * 网格**线格式**的无损性契约（ADR-0085 D1/D2）——`shapeEventDto` 裁 event 层 + `markets` 段之后，
 * 客户端复原出的 `PredictionEvent` 必须**逐字不变**。
 *
 * 🔴 crux 是一条**机器可判命题**（非字节阈值——字节随实况漂移，写进断言就是 flaky）：
 * 同一批上游 DTO，**新旧两条线格式各自过完 `mapGammaEvent` 后 `PredictionEvent` 深度相等**。
 * 配一条**反向断言**（线格式不含 `description` 等 30+ 无消费者字段）——只断言「含那 9 个」
 * 分不出「顺手把另外 30 个也带上了」。
 *
 * 样本三类各一（它们各自依赖不同的保留字段）：binary · multi（negRisk 多腿，**含 `active:false`
 * 占位槽**）· game（带 `sportsMarketType` 的异构赛事，`kind` 为 `unsupported`）。
 *
 * 断言对象是 `fetchFacetSurface` 的 `shapeEventDto`（spine/crypto/weather 三条管道的**唯一收口点**），
 * 但**驱动它的入口是 canonical `fetchSurfaceEvents`**——脊柱不自带出口，从实例打进去才是黑盒。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ODD_SPORTS_SIBLING_EVENT } from "../__fixtures__/oddSportsSiblingEvent";
import { projectPredictionCard } from "../../../domain/calculators/market/predictionCard";
import type { GammaEventDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { fetchSurfaceEvents } from "./fetchSurface";

/** 每条 market 都上线的字段 = `mapGammaMarket` 无条件实读的字段（ADR-0085 D1）。 */
const DECLARED_MARKET_FIELDS = [
  "id",
  "conditionId",
  "groupItemTitle",
  "outcomes",
  "clobTokenIds",
  "outcomePrices",
  "closed",
  "active",
  "sportsMarketType",
] as const;

/**
 * **只发给 `sportsMarketType` 非 null 的 market** 的三个主线排序键（PRD B3，票 03）。
 *
 * 🔴 **漏裁那半边由 `MarketWireGate` 编译期兜、多裁没有红灯** ⇒ 「条件下发」这条只能靠下面的键集断言：
 * 忘了条件（无条件发给全部 market）实测 +14.4% 字节，而 futures 那些 `null` 腿永远用不上它们。
 */
const SPORTS_ONLY_MARKET_FIELDS = ["competitive", "volumeNum", "liquidityNum"] as const;

/**
 * **只在被本地化的请求上**出现的键（SIGLA-564）：`canonicalOutcomes` 是取数层按英文基线 join 贴上去的，
 * 英文请求（本文件的夹具）下压根不存在，故它进「声明外不多出」的白名单、但不进 `toHaveProperty` 那类断言。
 *
 * 它**必须**上线格式（壳会再跑一次 `mapGammaEvent` 复原领域态），这一条由
 * `localeFallbackContract.test.ts` 的 wire 测钉。
 */
const LOCALIZED_ONLY_MARKET_FIELDS = ["canonicalOutcomes"] as const;

/**
 * 上游 market 的**真实肥形状**（实测 4,626 B / 个）：声明字段 + 一堆零消费者字段
 * （`description` 一个就占 31%）。测试里刻意用真字段名，改动漏裁哪个都会被反向断言点名。
 *
 * ⚠️ 三个排序键**每条 market 上游都给**（含 futures 的 `null` 腿）——夹具必须照这个形状，
 * 否则「条件下发」那条断言在「上游本来就没给」的夹具上恒绿。
 */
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
    competitive: 0.9821012055292297,
    volumeNum: 123.45,
    liquidityNum: 67.89,
    // ↓ 零消费者（`mapGammaMarket` 一个都不读）
    description: "x".repeat(1432),
    question: `Will ${id} happen?`,
    slug: `market-${id}`,
    image: `https://img/${id}-m.png`,
    icon: `https://img/${id}-m-icon.png`,
    questionID: `${id}-qid`,
    negRiskMarketID: `${id}-nrm`,
    negRiskRequestID: `${id}-nrr`,
    feeSchedule: { maker: "0", taker: "0" },
    resolvedBy: "0xresolver",
    submitted_by: "0xsubmitter",
    createdAt: "2026-01-01T00:00:00Z",
    startDate: "2026-01-02T00:00:00Z",
    // 买卖价差——⚠️ **不是**让分线值（那个叫 `line`），零消费者
    spread: 0.02,
    ...overrides,
  };
}

/**
 * 三向盘那种**一支一条 Yes/No 腿**的形态（票 04）：`sportsMarketType` 是赛盘档，两侧却是 Yes/No、
 * 腿名在 `groupItemTitle` —— 白名单裁剪的 `kind` 不变式全靠这种腿才触发得到。
 */
function yesNoLeg(id: string, sportsMarketType: string, title: string): Record<string, unknown> {
  return fatMarket(id, { sportsMarketType, groupItemTitle: title });
}

/** `GammaTeamDto` 声明的全部字段 = 卡片实读的全部字段（PRD D6 + 行式卡 B3 的 `record`）。 */
const DECLARED_TEAM_FIELDS = ["name", "alias", "logo", "color", "record"] as const;

/**
 * 上游 team 的**真实肥形状**（实测 `dota2-bb4-og-2026-08-04` / `wta-knutson-costoul-2026-08-03`，
 * 每队 10~12 键）：4 个声明字段 + `ordering`/`record`/`league`/`id`/`providerId`/`abbreviation`/
 * 时间戳这批零消费者。
 */
function fatTeam({
  name,
  alias,
  color,
  code,
  record,
}: {
  name: string;
  alias: string | null;
  color: string;
  code: string;
  record: string;
}): Record<string, unknown> {
  return {
    name,
    // 展示短名（网球有、电竞恒 null）——官网卡上印的就是 `alias ?? name`。
    alias,
    logo: `https://polymarket-upload.s3/${code}.png`,
    // 逐队不同（含 color）：同色夹具会让「把 teams[0] 的色广播给两侧」这类错映射恒绿。
    color,
    // 战绩：**两队取值必须不同**（一侧真战绩、一侧 `"0-0"` 占位）——同值夹具会让「把 teams[0] 的
    //   战绩广播给两侧」与「占位串没被归一化」两类错都恒绿。
    record,
    // ↓ 零消费者（`mapTeams` 一个都不读）。`abbreviation` 在这批里：它是小写代号不是展示短名，
    //   官网从不印（PRD D2 的字面表述被官网实测推翻，票 03）。
    abbreviation: code,
    id: 129549,
    league: "dota2",
    ordering: "home",
    providerId: 130768,
    createdAt: "2025-10-14T15:15:42.889864Z",
    updatedAt: "2026-05-14T02:50:39.80647Z",
  };
}

/** 上游 event 的肥形状（event 层字段同样含一批零消费者）。 */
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

/** binary · multi（含 `active:false` 占位槽）· game（`sportsMarketType` 异构盘）三类样本。 */
function sampleEvents(): Record<string, unknown>[] {
  // volume 逐级递减 = 网格排序（降序）的稳定期望顺序。
  const binary = fatEvent("binary", [fatMarket("binary-m")], { volume: 3000, volume24hr: 300 });
  const multi = fatEvent(
    "multi",
    [
      fatMarket("multi-a", { groupItemTitle: "Alice" }),
      fatMarket("multi-b", { groupItemTitle: "Bob" }),
      // negRisk 预留的未激活占位槽：`active:false` + `closed:false`（price 0.5 / vol 0），ACL 据此丢弃。
      fatMarket("multi-placeholder", {
        groupItemTitle: "Other",
        active: false,
        outcomePrices: '["0.5", "0.5"]',
      }),
    ],
    { negRisk: true, volume: 2000, volume24hr: 200 },
  );
  const game = fatEvent(
    "game",
    [
      fatMarket("game-ml", {
        outcomes: '["Lakers", "Celtics"]',
        sportsMarketType: "moneyline",
        groupItemTitle: "Match Winner",
      }),
      // 三档的排序键逐条取值不同：同值夹具会让「把第一条的排序键广播给全部候选」这类错映射恒绿
      fatMarket("game-total", {
        sportsMarketType: "totals",
        outcomes: '["Over", "Under"]',
        line: 10.5,
        competitive: 0.9957927755234136,
        volumeNum: 450.534215,
        liquidityNum: 39399.0154,
      }),
      fatMarket("game-spread", {
        sportsMarketType: "spreads",
        outcomes: '["Lakers", "Celtics"]',
        line: -3.5,
        competitive: 0.8812339,
        volumeNum: 88.25,
        liquidityNum: 1204.5,
      }),
      // 白名单外的兄弟档（分局盘）——票 05 的裁剪对象；卡上三列一格都用不到它。
      fatMarket("game-child", {
        sportsMarketType: "child_moneyline",
        competitive: 0.5356611447277055,
        volumeNum: 66,
        liquidityNum: 95.0399,
      }),
    ],
    {
      // 真 game 行都挂 `games` tag（卡片投影的 gate）——夹具照挂，否则「裁剪对卡面无影响」那条
      // 断言量的是回落卡、不是 game 卡。
      tags: [
        { id: "t-sports", slug: "sports", label: "Sports" },
        { id: "t-games", slug: "games", label: "Games" },
      ],
      live: true,
      ended: false,
      startTime: "2026-12-31T00:00:00Z",
      teams: [
        fatTeam({
          name: "Elina Svitolina",
          alias: "E. Svitolina",
          color: "#552583",
          code: "svitoli",
          record: "12-5",
        }),
        fatTeam({
          name: "Liquid",
          alias: null,
          color: "#007A33",
          code: "tl1",
          record: "0-0",
        }),
      ],
      score: "000-000|2-1|Bo3",
      period: "3/3",
      volume: 1000,
      volume24hr: 100,
    },
  );
  return [binary, multi, game];
}

/**
 * fake gamma：**网格那一发**（`order=volume24hr` 的 top-N 查询）返回三条样本，侧栏计数那批
 * （`limit=1`）返空。两者形状都是 `/events/pagination` 的 `{data, pagination}`。
 */
function stubGamma(events: Record<string, unknown>[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string) => {
      const url = typeof input === "string" ? input : input.url;
      const isGrid = new URL(url).searchParams.get("order") === "volume24hr";
      const rows = isGrid ? events : [];
      return Promise.resolve(
        new Response(JSON.stringify({ data: rows, pagination: { totalResults: rows.length } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("网格线格式 —— 裁到 mapper 实读字段（ADR-0085 D1）", () => {
  it("🔴 无损：新旧两条线格式各自过完 `mapGammaEvent` → `PredictionEvent` 深度相等", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    expect(events.map((e) => e.id)).toEqual(["binary", "multi", "game"]);
    for (const shaped of events) {
      // 旧线格式 = 同一条裁完的 event **配原样透传的 `markets` 段**（本票只动 market 层，
      // 拿它作基线才把比较范围钉在这次改动的 blast radius 上）。
      //
      // ⚠️ 只比**这次上线的那几条**：game 行的 `markets` 段从票 05 起按六值白名单裁条数，本命题
      // 量的是「留下来的 market 字段无损」；「留下哪几条」是另一个命题，由下面的裁剪 describe 单管
      // （两件事合成一条断言，会让裁剪的任何回归都伪装成「无损性挂了」）。
      const survivingIds = new Set((shaped.markets ?? []).map((m) => m.id));
      const rawMarkets = raw.find((r) => r["id"] === shaped.id)!["markets"] as Record<
        string,
        unknown
      >[];
      const oldWire = {
        ...shaped,
        markets: rawMarkets.filter((m) => survivingIds.has(m["id"] as string)),
      } as unknown as GammaEventDto;
      expect(mapGammaEvent(shaped as GammaEventDto)).toStrictEqual(mapGammaEvent(oldWire));
    }
  });

  it("🔴 反向断言：非赛盘 market 只剩 9 个声明字段（`description` 等零消费者字段全不上线）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const plainMarkets = events
      .filter((e) => e.id !== "game")
      .flatMap((e) => e.markets ?? []) as unknown as Record<string, unknown>[];
    expect(plainMarkets).toHaveLength(4);
    // 「声明外一个键都不多」——非赛盘的 `sportsMarketType` 上游本就没给，故量的是「不多出」不是「恰等于」
    const declared = new Set<string>([...DECLARED_MARKET_FIELDS, ...LOCALIZED_ONLY_MARKET_FIELDS]);
    for (const market of plainMarkets) {
      expect(Object.keys(market).filter((key) => !declared.has(key))).toEqual([]);
    }
    // 点名两个刻意丢掉的：`description`（零消费者）/ `spread`（买卖价差，与让分线值 `line` 同音不同义）
    expect(plainMarkets.flatMap(Object.keys)).not.toContain("description");
    expect(plainMarkets.flatMap(Object.keys)).not.toContain("spread");
  });

  it("🔴 三个排序键**只发给 `sportsMarketType` 非 null 的 market**（PRD B3 的条件下发）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const bySmt = (e: (typeof events)[number], sports: boolean) =>
      (e.markets ?? []).filter((m) => (m.sportsMarketType != null) === sports);
    const sportsMarkets = events.flatMap((e) => bySmt(e, true));
    const plainMarkets = events.flatMap((e) => bySmt(e, false));

    // 夹具两边都非空（否则下面两条断言里总有一条是空集恒绿）
    expect(sportsMarkets).toHaveLength(3);
    expect(plainMarkets).toHaveLength(4);
    for (const market of sportsMarkets) {
      for (const key of SPORTS_ONLY_MARKET_FIELDS) expect(market).toHaveProperty(key);
    }
    for (const market of plainMarkets) {
      for (const key of SPORTS_ONLY_MARKET_FIELDS) expect(market).not.toHaveProperty(key);
    }
    // 值逐条落到自己那条 market 上（不是广播）
    expect(sportsMarkets.map((m) => m.volumeNum)).toEqual([123.45, 450.534215, 88.25]);
  });

  it("🔴 让分 / 大小分的线值 `line` 下发（丢了整档就印不出来，只能退成 `—`）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const game = events.find((e) => e.id === "game")!;
    expect(game.markets?.map((m) => m.line)).toEqual([undefined, 10.5, -3.5]);
    // 复原后进实体：TOTAL 列靠它印 `O 10.5` / `U 10.5`
    const total = mapGammaEvent(game as GammaEventDto)?.markets.find(
      (m) => m.sportsMarketType === "totals",
    );
    expect(total?.line?.toString()).toBe("10.5");
    // moneyline 没有线值 —— `null` 而不是 `0`（`0` 是合法线值）
    expect(
      mapGammaEvent(game as GammaEventDto)?.markets.find((m) => m.sportsMarketType === "moneyline")
        ?.line,
    ).toBeNull();
  });

  it("multi：`active:false` 占位槽**照原样上线**（砍了它卡片会冒 price 0.5 / vol 0 的假档）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const multi = events.find((e) => e.id === "multi")!;
    expect(multi.markets?.map((m) => m.active)).toEqual([true, true, false]);
    // ACL 侧仍照丢：三腿上线、复原后只剩两条活跃腿。
    expect(mapGammaEvent(multi as GammaEventDto)?.markets).toHaveLength(2);
  });

  it("game：`sportsMarketType` 保留（丢了就定位不到决胜盘）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const game = events.find((e) => e.id === "game")!;
    expect(game.markets?.map((m) => m.sportsMarketType)).toEqual([
      "moneyline",
      "totals",
      "spreads",
    ]);
  });

  it("game：`teams`/`score`/`period` 确实下发（PRD D6）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const game = events.find((e) => e.id === "game")!;
    expect(game.teams?.map((t) => t.name)).toEqual(["Elina Svitolina", "Liquid"]);
    expect(game.teams?.map((t) => t.color)).toEqual(["#552583", "#007A33"]);
    // 展示短名下发，且 `alias` 为 null 的那一队保住 null（不被上一队的值广播）
    expect(game.teams?.map((t) => t.alias)).toEqual(["E. Svitolina", null]);
    // 战绩下发**原样**（占位串 `"0-0"` 也照发）——「视同无」是 domain 的判据，不在线格式提前抹掉
    expect(game.teams?.map((t) => t.record)).toEqual(["12-5", "0-0"]);
    expect(game.score).toBe("000-000|2-1|Bo3");
    expect(game.period).toBe("3/3");
    // 非赛事盘逐字不变：不因为线格式扩了三项就凭空多出键位。
    const binary = events.find((e) => e.id === "binary")!;
    expect("teams" in binary).toBe(false);
    expect("score" in binary).toBe(false);
    expect("period" in binary).toBe(false);
  });

  it("🔴 反向断言：`teams` 每队只剩 5 个声明字段（多裁没有红灯，只会撑大 payload）", async () => {
    stubGamma(sampleEvents());
    const { events } = await fetchSurfaceEvents("politics");

    const teamKeys = new Set(events.flatMap((e) => (e.teams ?? []).flatMap(Object.keys)));
    expect([...teamKeys].sort()).toEqual([...DECLARED_TEAM_FIELDS].sort());
    // 点名两个刻意丢掉的：`ordering`（ADR-0078 D3 不假设 home/away）/ `abbreviation`（小写代号非展示
    // 短名，官网从不印）。
    expect(teamKeys.has("ordering")).toBe(false);
    expect(teamKeys.has("abbreviation")).toBe(false);
  });

  it("🔴 teams 裁到 5 键仍无损：肥 team 与线格式 team 复原出的实体逐字相等", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    const shaped = events.find((e) => e.id === "game")!;
    const rawGame = raw.find((r) => r["id"] === "game")! as unknown as GammaEventDto;
    expect(mapGammaEvent(shaped as GammaEventDto)!.teams).toStrictEqual(
      mapGammaEvent(rawGame)!.teams,
    );
  });

  it("🔴 不截行数（D2）：**非 game 行**的 market 条数与上游逐条相同", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    // game 行是 D2 唯一的例外（票 05 的白名单裁剪，见下面的 describe）——其余一条都不许少。
    for (const shaped of events.filter((e) => e.id !== "game")) {
      const original = raw.find((r) => r["id"] === shaped.id)!;
      expect(shaped.markets).toHaveLength((original["markets"] as unknown[]).length);
    }
    // 截行会把异构赛事从 `unsupported` 静默变成 `multi`——这是拒绝截行的全部理由。
    expect(mapGammaEvent(events.find((e) => e.id === "game") as GammaEventDto)?.kind).toBe(
      "unsupported",
    );
  });
});

/**
 * game 行的 `markets` **白名单裁剪**（票 05）——D2「不许截行数」的唯一例外，靠 **gate + `kind` 不变式**
 * 两道闸把 D2 拒的那个风险（`kind` 静默翻转 ⇒ 卡片换渲染路径 / 整张消失）挡在门外。
 *
 * 四条命题各配一条断言：① 白名单内的档留、外的裁；② **gate 不命中的异形兄弟 event 一条不裁**
 * （真实快照，见 `ODD_SPORTS_SIBLING_EVENT`）；③ 非赛盘一条不裁；④ 裁后 `kind` 会变就整段不裁、且静默。
 */
describe("game 行 markets 白名单裁剪（票 05）", () => {
  it("🔴 白名单内的三档全留、白名单外的兄弟档裁掉，且 `kind` 不变", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    const shaped = events.find((e) => e.id === "game")!;
    const rawGame = raw.find((r) => r["id"] === "game")! as unknown as GammaEventDto;
    expect(shaped.markets?.map((m) => m.id)).toEqual(["game-ml", "game-total", "game-spread"]);
    // 上游那条 `child_moneyline`（分局盘）确实在夹具里 —— 否则「裁掉了」是空断言
    expect((rawGame.markets ?? []).map((m) => m.sportsMarketType)).toContain("child_moneyline");
    expect(mapGammaEvent(shaped as GammaEventDto)?.kind).toBe(mapGammaEvent(rawGame)?.kind);
  });

  it("🔴 用户看不到差别：game 卡投影（两侧 + SPREAD/TOTAL 两列）裁前裁后逐字相等", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    const shaped = events.find((e) => e.id === "game")!;
    const rawGame = raw.find((r) => r["id"] === "game")! as unknown as GammaEventDto;
    const before = projectPredictionCard(mapGammaEvent(rawGame)!);
    const after = projectPredictionCard(mapGammaEvent(shaped as GammaEventDto)!);
    // 夹具真的走到 game 卡那条分支（回落卡上这条断言会恒绿——它压根不读那三档）
    expect(before?.kind).toBe("game");
    expect(after).toStrictEqual(before);
  });

  it("🔴 gate 不命中：真实异形兄弟 event（`games` tag + 2 队 + 23 条 smt 全非 null，白名单 0 条）整段不裁", async () => {
    const odd = ODD_SPORTS_SIBLING_EVENT;
    const rawMarkets = odd["markets"] as Record<string, unknown>[];
    // 夹具三个「长得像 game 盘」的信号全为真 —— 这正是三个 gate 候选各自被证伪的地方；
    // 哪天夹具漂了（比如换成一条没有 `games` tag 的行），下面那条「不裁」就不再证明任何事。
    expect((odd["tags"] as { slug: string }[]).map((t) => t.slug)).toContain("games");
    expect(odd["teams"]).toHaveLength(2);
    expect(rawMarkets.every((m) => m["sportsMarketType"] != null)).toBe(true);
    expect(rawMarkets.length).toBeGreaterThan(10);

    stubGamma([odd]);
    const { events } = await fetchSurfaceEvents("politics");
    const shaped = events.find((e) => e.id === odd["id"])!;

    // 一条不少（按 id 逐条对齐，不只是条数相等）
    expect(shaped.markets?.map((m) => m.id)).toEqual(rawMarkets.map((m) => m["id"]));
    // 裁空的症状：`multi`/`unsupported` → `unsupported(empty)` ⇒ 卡片静默消失
    expect(mapGammaEvent(shaped as GammaEventDto)?.markets.length).toBeGreaterThan(0);
  });

  it("普通盘（`sportsMarketType` 缺席）一条不裁 —— gate 天然不命中", async () => {
    const raw = sampleEvents();
    stubGamma(raw);
    const { events } = await fetchSurfaceEvents("politics");

    for (const id of ["binary", "multi"]) {
      const shaped = events.find((e) => e.id === id)!;
      const original = raw.find((r) => r["id"] === id)!["markets"] as unknown[];
      expect(shaped.markets).toHaveLength(original.length);
    }
  });

  it("🔴 不变式上半：逐腿渲染的卡（`multi`）一条腿都不许少 —— `kind` 前后同为 `multi` 也照样不裁", async () => {
    // 光比「裁前后 `kind` 相等」挡不住这一形态：三条白名单 Yes/No 腿 + 一条非白名单 Yes/No 腿，
    // 裁前裁后都是 `multi` ⇒ 闸放行的话，multi 卡就**少印一行候选**（`paletteIndex` 还整体位移），
    // 而这是用户直接看得见的少画。∴ 判据是「裁前 `kind` 必须是 `unsupported`」（没有逐腿渲染路的那种）。
    const legs = ["a", "b", "c"].map((k) =>
      yesNoLeg(`keep-${k}`, "moneyline", `Team ${k.toUpperCase()}`),
    );
    const stable = fatEvent("stable", [...legs, yesNoLeg("keep-x", "1x2", "Any team wins")], {
      tags: [{ id: "t-games", slug: "games", label: "Games" }],
    });

    stubGamma([stable]);
    const { events } = await fetchSurfaceEvents("politics");
    const shaped = events.find((e) => e.id === "stable")!;

    // 前提：裁与不裁的 `kind` 都是 `multi`（不然本用例量的是下面那条闸）
    expect(mapGammaEvent(stable as unknown as GammaEventDto)?.kind).toBe("multi");
    expect(shaped.markets?.map((m) => m.id)).toEqual(["keep-a", "keep-b", "keep-c", "keep-x"]);
  });

  it("🔴 不变式下半：裁后 `kind` 会翻转（→ `binary`）就整段不裁，且**静默**（不 warn）", async () => {
    // 足球三向盘的形态（票 04）：moneyline 是**多条 Yes/No 腿**。哪个联赛只出 1 条白名单腿、
    // 兄弟档又是非-Yes/No（⇒ 裁前 `unsupported`）时，裁完就塌成 `binary` —— 卡片整个换一条渲染路径。
    // 今天线上量不到这个组合（game 行的 `kind` 12/12 恒 `unsupported` 且裁后仍是），故只能构造夹具驱动。
    const flipping = fatEvent(
      "flip",
      [
        yesNoLeg("flip-ml", "moneyline", "Team A"),
        // 非-Yes/No 的兄弟档 ⇒ 裁前 `unsupported`（gate 与不变式上半都放行），裁掉它就只剩一条 Yes/No
        fatMarket("flip-corners", {
          sportsMarketType: "total_corners",
          outcomes: '["Over", "Under"]',
          line: 8.5,
        }),
      ],
      { tags: [{ id: "t-games", slug: "games", label: "Games" }] },
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    stubGamma([flipping]);
    const { events } = await fetchSurfaceEvents("politics");
    const shaped = events.find((e) => e.id === "flip")!;

    // 裁的话就是 `unsupported → binary`（先证明这个前提成立，否则本用例在量一条不会翻转的夹具）
    expect(mapGammaEvent(flipping as unknown as GammaEventDto)?.kind).toBe("unsupported");
    expect(shaped.markets?.map((m) => m.id)).toEqual(["flip-ml", "flip-corners"]);
    expect(mapGammaEvent(shaped as GammaEventDto)?.kind).toBe("unsupported");
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });
});
