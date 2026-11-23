import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import {
  projectDetailView,
  projectEventDetail,
  projectGameDetail,
  projectUpDownDetail,
} from "./eventDetail";
import { projectPredictionCard } from "./predictionCard";

const yesNoMarket = (id: string, groupItemTitle: string | null, yes: string, no: string) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yes }),
      new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: no }),
    ],
  });

const upDownMarket = (id: string, up: string, down: string) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-up`, label: "Up", price: up }),
      new OutcomeToken({ clobTokenId: `${id}-down`, label: "Down", price: down }),
    ],
  });

/** 赛事腿：两侧 = 队名（非 Yes/No）；`sportsMarketType` 决定它是不是决胜盘。 */
const teamMarket = (
  id: string,
  sportsMarketType: string,
  groupItemTitle: string | null,
  [teamA, priceA]: [string, string],
  [teamB, priceB]: [string, string],
) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle,
    isResolved: false,
    sportsMarketType,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-a`, label: teamA, price: priceA }),
      new OutcomeToken({ clobTokenId: `${id}-b`, label: teamB, price: priceB }),
    ],
  });

/** 让分 / 大小盘：带 `line` + 主线排序键（`competitive` 定主线，实测同档常常不是数组首条）。 */
const lineMarket = (
  id: string,
  sportsMarketType: string,
  line: string | null,
  [sideA, priceA]: [string, string],
  [sideB, priceB]: [string, string],
  competitive = "0",
) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    isResolved: false,
    sportsMarketType,
    ...(line === null ? {} : { line }),
    mainLineRank: { competitive },
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-a`, label: sideA, price: priceA }),
      new OutcomeToken({ clobTokenId: `${id}-b`, label: sideB, price: priceB }),
    ],
  });

const eventWith = (
  markets: PredictionMarket[],
  tags: string[] = [],
  teams: { readonly name: string }[] = [],
) =>
  new PredictionEvent({
    id: "e1",
    slug: "who-wins",
    title: "Who wins?",
    imageUrl: "https://img/x.png",
    endDateIso: "2026-07-20T00:00:00Z",
    volume: 1_344_929,
    volume24hr: 1_344_929,
    liquidity: 500_000,
    negRisk: false,
    tags,
    teams: teams.map((team) => ({ ...team, alias: null, logo: null, color: null, record: null })),
    markets,
  });

describe("projectEventDetail — binary", () => {
  it("binary → 唯一一行、自带 Yes/No 两侧真实 token；headline = 该行；stats 透传", () => {
    const view = projectEventDetail(eventWith([yesNoMarket("m", null, "0.235", "0.765")]));
    expect(view).not.toBeNull();
    expect(view!.kind).toBe("binary");
    expect(view!.title).toBe("Who wins?");
    expect(view!.liquidity.toFixed(0)).toBe("500000");
    // 一行 = 一条腿（非 Yes 一行 / No 一行）——行上直接可选两侧。
    expect(view!.outcomes).toHaveLength(1);
    expect(view!.outcomes[0]!.label).toBe("Yes");
    expect(view!.outcomes[0]!.marketId).toBe("m");
    // 两侧 tokenId 均 by-label 定位；No = 真实 No token 价（非 1−Yes 补数）。
    expect(view!.headline.yes.tokenId).toBe("m-y");
    expect(view!.headline.yes.price.toString()).toBe("0.235");
    expect(view!.headline.no.tokenId).toBe("m-n");
    expect(view!.headline.no.price.toString()).toBe("0.765");
    // 真 Yes/No ⇒ isYesNo 恒真，壳据此走恒定结果色（ADR-0139 §10 / SIGLA-804）。
    expect(view!.headline.isYesNo).toBe(true);
  });

  it("headline 恒 = outcomes[0]（票据默认选中 = 列表首行，两者不会漂移）", () => {
    const view = projectEventDetail(eventWith([yesNoMarket("m", null, "0.4", "0.6")]));
    expect(view!.headline).toBe(view!.outcomes[0]);
  });
});

describe("projectEventDetail — multi", () => {
  it("multi → 候选行按 chance 降序，每行自带两侧真实 token；headline = top 候选", () => {
    const view = projectEventDetail(
      eventWith([
        yesNoMarket("a", "Argentina", "0.30", "0.70"),
        yesNoMarket("b", "Spain", "0.52", "0.48"),
        yesNoMarket("c", "France", "0.11", "0.89"),
      ]),
    );
    expect(view!.kind).toBe("multi");
    expect(view!.outcomes.map((o) => o.label)).toEqual(["Spain", "Argentina", "France"]);
    expect(view!.headline.label).toBe("Spain");
    expect(view!.headline.marketId).toBe("b");
    expect(view!.headline.yes.tokenId).toBe("b-y");
    expect(view!.headline.yes.price.toString()).toBe("0.52");
    // Spain 的 No = 真实 No token 价（0.48），非 1−0.52。
    expect(view!.headline.no.tokenId).toBe("b-n");
    expect(view!.headline.no.price.toString()).toBe("0.48");
    // 非-headline 候选也带完整两侧 → 列表任意一行都能下单（不止 headline）。
    expect(view!.outcomes[1]!.no.tokenId).toBe("a-n");
    expect(view!.outcomes[1]!.no.price.toString()).toBe("0.7");
  });

  it("各行 Yes 价不强行归一（和 ≠ 100% 按实显示）", () => {
    const view = projectEventDetail(
      eventWith([yesNoMarket("a", "A", "0.6", "0.4"), yesNoMarket("b", "B", "0.6", "0.4")]),
    );
    expect(view!.outcomes.map((o) => o.yes.price.toString())).toEqual(["0.6", "0.6"]);
  });

  it("groupItemTitle=null 的腿守卫跳过；multi 全 null → null", () => {
    const partial = projectEventDetail(
      eventWith([yesNoMarket("a", "A", "0.4", "0.6"), yesNoMarket("b", null, "0.9", "0.1")]),
    );
    expect(partial!.outcomes.map((o) => o.label)).toEqual(["A"]);
    // ≥2 腿全 null groupItemTitle → multi 无可渲染候选行 → null。
    expect(
      projectEventDetail(
        eventWith([yesNoMarket("a", null, "0.4", "0.6"), yesNoMarket("b", null, "0.9", "0.1")]),
      ),
    ).toBeNull();
  });
});

describe("projectEventDetail — unsupported", () => {
  it("异构 / 空 → null", () => {
    expect(projectEventDetail(eventWith([]))).toBeNull();
  });
});

describe("projectUpDownDetail / projectDetailView — updown 详情（票 14）", () => {
  it("updown 事件 → projectUpDownDetail：kind updown + %Up/两侧 cents + cadence", () => {
    const view = projectUpDownDetail(
      eventWith([upDownMarket("m", "0.44", "0.57")], ["crypto", "up-or-down", "bitcoin", "5M"]),
    );
    expect(view).not.toBeNull();
    expect(view!.kind).toBe("updown");
    expect(view!.upTokenId).toBe("m-up");
    expect(view!.downTokenId).toBe("m-down");
    expect(view!.upChance.toNumber()).toBeCloseTo(0.44);
    // Down = 真实 down token 价（非 1−Up 补数）
    expect(view!.downChance.toNumber()).toBeCloseTo(0.57);
    expect(view!.cadence).toBe("5M");
    expect(view!.ticker).toBe("BTC"); // 拼简洁 h1 零件（票 16）
  });

  it("非-updown（Yes/No / 空 / 多 market）→ projectUpDownDetail null", () => {
    expect(projectUpDownDetail(eventWith([yesNoMarket("m", null, "0.5", "0.5")]))).toBeNull();
    expect(projectUpDownDetail(eventWith([]))).toBeNull();
    expect(
      projectUpDownDetail(
        eventWith([upDownMarket("a", "0.5", "0.5"), upDownMarket("b", "0.5", "0.5")]),
      ),
    ).toBeNull();
  });

  it("projectDetailView 分发：updown→updown、binary→binary、multi→multi", () => {
    expect(projectDetailView(eventWith([upDownMarket("m", "0.6", "0.4")]))!.kind).toBe("updown");
    expect(projectDetailView(eventWith([yesNoMarket("m", null, "0.6", "0.4")]))!.kind).toBe(
      "binary",
    );
    expect(
      projectDetailView(
        eventWith([yesNoMarket("a", "A", "0.6", "0.4"), yesNoMarket("b", "B", "0.3", "0.7")]),
      )!.kind,
    ).toBe("multi");
  });

  it("回归：updown 事件经 projectDetailView 不再返 null（修 Market not found）", () => {
    expect(projectDetailView(eventWith([upDownMarket("m", "0.44", "0.57")]))).not.toBeNull();
  });
});

describe("评论流归属转发到投影（票 10 / PRD R4）", () => {
  /** 带 series 的 event（updown 那类滚动窗：窗级计数恒 0、系列级才是真数）。 */
  const seriesEvent = (markets: PredictionMarket[]) =>
    new PredictionEvent({
      id: "790212",
      slug: "btc-updown-5m-1785843000",
      title: "Bitcoin Up or Down",
      imageUrl: null,
      endDateIso: "2026-08-04T00:05:00Z",
      volume: 0,
      volume24hr: 0,
      liquidity: 0,
      negRisk: false,
      tags: ["crypto", "up-or-down", "bitcoin", "5M"],
      seriesId: "10684",
      commentCount: 0,
      seriesCommentCount: 95_699,
      markets,
    });

  // 🔴 两个 body 的 props 只有投影、没有 PredictionEvent ⇒ 只补到 entity 等于壳拿不到。
  it("updown 详情：转发 series 级 ref + 系列计数（切窗列表不变的根因）", () => {
    const view = projectUpDownDetail(seriesEvent([upDownMarket("m", "0.44", "0.57")]))!;

    expect(view.commentStream).toEqual({ kind: "series", id: "10684" });
    expect(view.commentCount).toBe(95_699);
  });

  it("通用详情：无 series 的 event 转发 event 级 ref + 自身计数", () => {
    const view = projectEventDetail(eventWith([yesNoMarket("m", null, "0.6", "0.4")]))!;

    expect(view.commentStream).toEqual({ kind: "event", id: "e1" });
    expect(view.commentCount).toBe(0);
  });

  it("game 详情同样转发（体育/电竞盘的流挂在赛事系列上）", () => {
    const gameEvent = new PredictionEvent({
      id: "g-evt",
      slug: "cs2-ts7-mouz-2026-08-02",
      title: "Spirit vs MOUZ",
      imageUrl: null,
      endDateIso: "2026-08-02T00:00:00Z",
      volume: 0,
      volume24hr: 0,
      liquidity: 0,
      negRisk: false,
      tags: ["games"],
      // 🔴 id 与计数取**不同**数字：取值撞在一起的话，「从 id 派生计数」这种实现也能绿。
      seriesId: "8867",
      seriesCommentCount: 6_653,
      markets: [
        teamMarket("ml", "moneyline", "Match Winner", ["Spirit", "0.32"], ["MOUZ", "0.68"]),
      ],
    });

    const view = projectGameDetail(gameEvent)!;

    expect(view.commentStream).toEqual({ kind: "series", id: "8867" });
    expect(view.commentCount).toBe(6_653);
  });
});

describe("projectGameDetail / projectDetailView — game 详情（体育/电竞赛事盘）", () => {
  /** 实测形状（gamma `cs2-ts7-mouz-2026-08-02`）：决胜盘埋在 30+ 条分局 / 让分 / 大小盘之间。 */
  const gameEvent = () =>
    eventWith(
      [
        teamMarket("g1", "child_moneyline", "Map 1 Winner", ["Spirit", "0"], ["MOUZ", "1"]),
        teamMarket("ml", "moneyline", "Match Winner", ["Spirit", "0.32"], ["MOUZ", "0.68"]),
        teamMarket("ou", "totals", "O/U 3.5 Games", ["Over", "0.9995"], ["Under", "0.0005"]),
      ],
      ["esports", "counter-strike-2", "games", "sports"],
    );

  it("game 事件 → 一行决胜盘，两侧 = 两支队伍的真实 token（分局 / 大小盘不取，ADR-0078 D4）", () => {
    const view = projectGameDetail(gameEvent());
    expect(view).not.toBeNull();
    expect(view!.kind).toBe("game");
    expect(view!.outcomes).toHaveLength(1);
    expect(view!.headline).toBe(view!.outcomes[0]);
    expect(view!.headline.marketId).toBe("ml");
    expect(view!.headline.label).toBe("Match Winner");
    // 两侧保 Gamma 顺序、各取真实 token 价（不用补数）。
    expect(view!.headline.yes.label).toBe("Spirit");
    expect(view!.headline.yes.tokenId).toBe("ml-a");
    expect(view!.headline.yes.price.toString()).toBe("0.32");
    expect(view!.headline.no.label).toBe("MOUZ");
    expect(view!.headline.no.tokenId).toBe("ml-b");
    expect(view!.headline.no.price.toString()).toBe("0.68");
    // 两队盘的 `.yes`/`.no` 是结构命名（首侧/次侧），队名非真 Yes/No ⇒ isYesNo 恒假，壳据此跟随冷暖轴
    // 而非固定色——回归 SIGLA-804 那个「假设有 `.yes`/`.no` 字段就是 Yes/No 语义」的错判。
    expect(view!.headline.isYesNo).toBe(false);
  });

  it("无 games tag / 无决胜盘 → null（gate 与 select 与 projectGameCard 同款）", () => {
    expect(
      projectGameDetail(
        eventWith(
          [teamMarket("ml", "moneyline", "Match Winner", ["A", "0.5"], ["B", "0.5"])],
          ["esports"],
        ),
      ),
    ).toBeNull();
    expect(
      projectGameDetail(
        eventWith(
          [teamMarket("g1", "child_moneyline", "Map 1 Winner", ["A", "0.5"], ["B", "0.5"])],
          ["games"],
        ),
      ),
    ).toBeNull();
  });

  it("回归：game 事件经 projectDetailView 不再返 null（修 Market not found）", () => {
    const view = projectDetailView(gameEvent());
    expect(view).not.toBeNull();
    expect(view!.kind).toBe("game");
  });
});

describe("projectGameDetail — 三档分组行（PRD H1，票 12）", () => {
  /**
   * 实测形状（MLB 一场 = moneyline 1 + spreads 4~8 + totals 3~5）：候选**乱序**给，且主线
   * （`competitive` 最高）都不是数组首条——照数组序印就会与行卡印出不同的线。
   */
  const threeTierEvent = () =>
    eventWith(
      [
        lineMarket("t8", "totals", "8.5", ["Over", "0.48"], ["Under", "0.52"], "0.4"),
        teamMarket("ml", "moneyline", "Match Winner", ["Spirit", "0.32"], ["MOUZ", "0.68"]),
        lineMarket("s2", "spreads", "-2.5", ["Spirit", "0.3"], ["MOUZ", "0.7"], "0.5"),
        // 非白名单档：分局盘 / 首局得分盘——一律不进 outcomes（本期不做 tab）。
        teamMarket("g1", "child_moneyline", "Map 1 Winner", ["Spirit", "0.4"], ["MOUZ", "0.6"]),
        lineMarket("nrfi", "nrfi", "0.5", ["Yes", "0.6"], ["No", "0.4"], "0.99"),
        lineMarket("s1", "spreads", "-1.5", ["Spirit", "0.45"], ["MOUZ", "0.55"], "0.9"),
        lineMarket("t7", "totals", "7.5", ["Over", "0.51"], ["Under", "0.49"], "0.8"),
        lineMarket("s0", "spreads", "-0.5", ["Spirit", "0.6"], ["MOUZ", "0.4"], "0.7"),
      ],
      ["esports", "counter-strike-2", "games", "sports"],
    );

  it("组序 Moneyline → Spreads → Totals，每档列全部候选、主线置顶、其余按 line 升序", () => {
    const view = projectGameDetail(threeTierEvent())!;
    expect(view.outcomes.map((row) => row.marketId)).toEqual([
      "ml",
      // 主线 = competitive 最高的 s1（-1.5），其余按线值升序：-2.5 → -0.5。
      "s1",
      "s2",
      "s0",
      // totals 主线 = t7（competitive 0.8）。
      "t7",
      "t8",
    ]);
    expect(view.outcomes.map((row) => row.tier?.tier ?? null)).toEqual([
      "moneyline",
      "spread",
      "spread",
      "spread",
      "total",
      "total",
    ]);
    // 白名单外的档一条都不进（`child_moneyline` 的 competitive 更高也不进）。
    expect(view.outcomes.map((row) => row.marketId)).not.toContain("g1");
    expect(view.outcomes.map((row) => row.marketId)).not.toContain("nrfi");
    // paletteIndex 按最终行序编号（图的配色槽位，不是名次）。
    expect(view.outcomes.map((row) => row.paletteIndex)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("headline 仍 = ML 主线行 ⇒ 概率图与票据默认零改动（PRD H6）", () => {
    const view = projectGameDetail(threeTierEvent())!;
    expect(view.kind).toBe("game");
    expect(view.headline).toBe(view.outcomes[0]);
    expect(view.headline.marketId).toBe("ml");
    expect(view.headline.tier).toEqual({ tier: "moneyline", line: null });
    // ML 两侧无线值（壳只印档名）。
    expect(view.headline.yes.line).toBeNull();
    expect(view.headline.no.line).toBeNull();
  });

  it("行 label 的原料 = 档 + 线值；侧别线值 = 首侧 line / 次侧 -line，TOTAL 两侧同值", () => {
    const view = projectGameDetail(threeTierEvent())!;
    const spread = view.outcomes.find((row) => row.marketId === "s1")!;
    expect(spread.tier!.line!.toString()).toBe("-1.5");
    expect(spread.yes.label).toBe("Spirit");
    expect(spread.yes.line!.toString()).toBe("-1.5");
    expect(spread.no.label).toBe("MOUZ");
    expect(spread.no.line!.toString()).toBe("1.5");
    const total = view.outcomes.find((row) => row.marketId === "t7")!;
    expect(total.tier!.line!.toString()).toBe("7.5");
    // 两侧按 label 定位（不是数组下标）。
    expect(total.yes.label).toBe("Over");
    expect(total.no.label).toBe("Under");
    expect(total.yes.line!.toString()).toBe("7.5");
    expect(total.no.line!.toString()).toBe("7.5");
    // spread/total 两侧是队名 / 线值，非真 Yes/No ⇒ isYesNo 恒假（ADR-0139 §10 / SIGLA-804）。
    expect(spread.isYesNo).toBe(false);
    expect(total.isYesNo).toBe(false);
  });

  /**
   * 🔴 本票的真闸（PRD H2 的单元层那一半）：**行卡六格印的每个 token 都必须在详情页上找得到**——
   * 「点了看不到那一档」的形态本身。跨两条取数路径的那一半在票 13 的 integration 层。
   */
  it("环闭合：行卡六格的每个 tokenId ∈ 详情 outcomes 的两侧", () => {
    const event = threeTierEvent();
    const card = projectPredictionCard(event);
    expect(card?.kind).toBe("game");
    const cardTokenIds =
      card?.kind === "game"
        ? [
            ...card.outcomes.map((o) => o.tokenId),
            ...(card.spread ?? []).map((s) => s.tokenId),
            ...(card.total ?? []).map((s) => s.tokenId),
          ]
        : [];
    expect(cardTokenIds).toHaveLength(6);
    const detailTokenIds = new Set(
      projectGameDetail(event)!.outcomes.flatMap((row) => [row.yes.tokenId, row.no.tokenId]),
    );
    for (const tokenId of cardTokenIds) expect(detailTokenIds).toContain(tokenId);
  });

  it("🔴 让分候选的可渲染谓词与行卡同一份：三 token 的让分盘两面一起丢（候选集不许分叉）", () => {
    const threeToken = new PredictionMarket({
      id: "s3t",
      conditionId: "0xs3t",
      groupItemTitle: null,
      isResolved: false,
      sportsMarketType: "spreads",
      line: "-1.5",
      mainLineRank: { competitive: "0.99" },
      tokens: [
        new OutcomeToken({ clobTokenId: "s3t-a", label: "A", price: "0.3" }),
        new OutcomeToken({ clobTokenId: "s3t-b", label: "B", price: "0.3" }),
        new OutcomeToken({ clobTokenId: "s3t-c", label: "C", price: "0.4" }),
      ],
    });
    const event = eventWith(
      [
        teamMarket("ml", "moneyline", "Match Winner", ["A", "0.5"], ["B", "0.5"]),
        threeToken,
        lineMarket("ok", "spreads", "-2.5", ["A", "0.4"], ["B", "0.6"], "0.5"),
      ],
      ["games"],
    );
    const card = projectPredictionCard(event);
    const detailIds = projectGameDetail(event)!.outcomes.map((row) => row.marketId);
    expect(detailIds).toEqual(["ml", "ok"]);
    // 行卡那一格也落在同一条候选上（两面同线）。
    expect(card?.kind === "game" ? card.spread?.[0]?.tokenId : null).toBe("ok-a");
  });

  it("渲不出来的候选在选主线**之前**滤掉（缺线值的那条不许吃掉整档）", () => {
    const view = projectGameDetail(
      eventWith(
        [
          teamMarket("ml", "moneyline", "Match Winner", ["A", "0.5"], ["B", "0.5"]),
          lineMarket("bad", "spreads", null, ["A", "0.5"], ["B", "0.5"], "0.99"),
          lineMarket("ok", "spreads", "-3.5", ["A", "0.4"], ["B", "0.6"], "0.5"),
        ],
        ["games"],
      ),
    )!;
    expect(view.outcomes.map((row) => row.marketId)).toEqual(["ml", "ok"]);
  });
});

describe("projectGameDetail — 足球三向（修存量：只印 1 行、Draw 与客队被丢掉）", () => {
  const soccerEvent = () =>
    eventWith(
      [
        yesNoLeg("home", "FK Bodø/Glimt", "0.55"),
        yesNoLeg("draw", "Draw (FK Bodø/Glimt vs. RU Saint-Gilloise)", "0.24"),
        yesNoLeg("away", "RU Saint-Gilloise", "0.21"),
      ],
      ["soccer", "games", "sports"],
      [{ name: "FK Bodø/Glimt" }, { name: "RU Saint-Gilloise" }],
    );

  /** 三向盘的一支 = 一条 Yes/No 腿（同为 `moneyline`），腿名在 `groupItemTitle`。 */
  function yesNoLeg(id: string, groupItemTitle: string, yes: string) {
    return new PredictionMarket({
      id,
      conditionId: `0x${id}`,
      groupItemTitle,
      isResolved: false,
      sportsMarketType: "moneyline",
      tokens: [
        new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yes }),
        new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.4" }),
      ],
    });
  }

  it("三条 moneyline market 各一行，按 teams[] 顺序、Draw 居中", () => {
    const view = projectGameDetail(soccerEvent())!;
    expect(view.outcomes.map((row) => row.marketId)).toEqual(["home", "draw", "away"]);
    expect(view.outcomes.map((row) => row.label)).toEqual([
      "FK Bodø/Glimt",
      "Draw (FK Bodø/Glimt vs. RU Saint-Gilloise)",
      "RU Saint-Gilloise",
    ]);
    // 腿自带名字 ⇒ 不拼档名（三行都印 `Moneyline` 会撞名，D7 例外）。
    expect(view.outcomes.map((row) => row.tier)).toEqual([null, null, null]);
    // 每行两侧 = 该腿的真实 Yes/No token（按 label 定位）。
    expect(view.outcomes[1]!.yes.tokenId).toBe("draw-y");
    expect(view.outcomes[1]!.yes.price.toString()).toBe("0.24");
    expect(view.outcomes[1]!.no.tokenId).toBe("draw-n");
    // 三向盘每条腿都是真 Yes/No token（label "Yes"/"No"）⇒ isYesNo 恒真，与两队盘（false）分槽
    // （ADR-0139 §10 / SIGLA-804）。
    expect(view.outcomes.every((row) => row.isYesNo)).toBe(true);
  });

  it("腿序与上游数组序无关：market 乱序给，仍按 teams[] 排（Draw 不会被印成一支队）", () => {
    const scrambled = eventWith(
      [
        yesNoLeg("draw", "Draw (A vs. B)", "0.24"),
        yesNoLeg("away", "B", "0.21"),
        yesNoLeg("home", "A", "0.55"),
      ],
      ["soccer", "games"],
      [{ name: "A" }, { name: "B" }],
    );
    expect(projectGameDetail(scrambled)!.outcomes.map((row) => row.marketId)).toEqual([
      "home",
      "draw",
      "away",
    ]);
  });

  it("🔴 一条腿都配不上队名 → 整体退回 Gamma 原序（Draw 不许顶到第一行当 headline）", () => {
    // 腿名与 teams[] 漂开（`Internazionale` vs `Inter Milan`）：没有参照物时把 Draw 塞到「两队中间」
    // 会让它成为 outcomes[0] = headline ⇒ 图与票据默认选中都落到平局上。
    const drifted = eventWith(
      [
        yesNoLeg("draw", "Draw (A vs. B)", "0.24"),
        yesNoLeg("home", "Internazionale", "0.55"),
        yesNoLeg("away", "Napoli", "0.21"),
      ],
      ["soccer", "games"],
      [{ name: "Inter Milan" }, { name: "SSC Napoli" }],
    );
    expect(projectGameDetail(drifted)!.outcomes.map((row) => row.marketId)).toEqual([
      "draw",
      "home",
      "away",
    ]);
    // teams 整个缺席时同理（不是把 Draw 挪到前面）。
    const noTeams = eventWith(
      [
        yesNoLeg("home", "A", "0.55"),
        yesNoLeg("draw", "Draw (A vs. B)", "0.24"),
        yesNoLeg("away", "B", "0.21"),
      ],
      ["soccer", "games"],
    );
    expect(projectGameDetail(noTeams)!.outcomes.map((row) => row.marketId)).toEqual([
      "home",
      "draw",
      "away",
    ]);
  });

  it("单条 Yes/No 腿不算三向盘 → null（`games` tag 也挂在兄弟衍生 event 上）", () => {
    const single = eventWith([yesNoLeg("home", "A", "0.55")], ["soccer", "games"], [{ name: "A" }]);
    expect(projectGameDetail(single)).toBeNull();
  });
});

describe("projectDetailView — 与卡片投影的对称性", () => {
  /**
   * 🔴 复发三次的 bug 类：列表面新增一个卡片形态、详情面没跟 ⇒ 卡片能点，点进去 "Market not found."。
   * 判据 = **列表面渲得出的事件，详情面必须也渲得出**。新增 card kind 时这张名册要一起加一行
   * （编译期那道闸在 `eventDetail.ts` 的 `DETAIL_BY_CARD_KIND`）。
   */
  const ROSTER = {
    binary: eventWith([yesNoMarket("m", null, "0.6", "0.4")]),
    multi: eventWith([yesNoMarket("a", "A", "0.6", "0.4"), yesNoMarket("b", "B", "0.3", "0.7")]),
    updown: eventWith([upDownMarket("m", "0.6", "0.4")], ["crypto", "up-or-down", "bitcoin", "5M"]),
    game: eventWith(
      [teamMarket("ml", "moneyline", "Match Winner", ["Spirit", "0.32"], ["MOUZ", "0.68"])],
      ["esports", "games"],
    ),
  };

  it.each(Object.entries(ROSTER))("%s 卡渲得出 ⇒ 详情也渲得出", (kind, event) => {
    expect(projectPredictionCard(event)?.kind).toBe(kind);
    expect(projectDetailView(event)).not.toBeNull();
  });
});
