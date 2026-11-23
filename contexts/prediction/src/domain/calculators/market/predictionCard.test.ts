import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import {
  PredictionEvent,
  type PredictionEventFields,
  type PredictionEventTeam,
} from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { isLiveGame, type LiveGameFields } from "../game/liveGame";
import { projectPredictionCard, projectPredictionCards } from "./predictionCard";

const yesNoMarket = (
  id: string,
  groupItemTitle: string | null,
  yesPrice: string,
): PredictionMarket =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yesPrice }),
      new OutcomeToken({
        clobTokenId: `${id}-n`,
        label: "No",
        // 只测投影分流，No 价随意（读端不依赖其为补数）
        price: "0.5",
      }),
    ],
  });

const eventWith = (markets: PredictionMarket[]) =>
  new PredictionEvent({
    id: "e1",
    slug: "who-wins",
    title: "Who wins?",
    imageUrl: "https://img/x.png",
    endDateIso: "2026-07-20T00:00:00Z",
    volume: 5000000, // 总量 ≠ 24h，证明卡片 "Vol." 读的是累计总量而非 volume24hr
    volume24hr: 1344929.28,
    liquidity: 500000,
    negRisk: false,
    markets,
  });

const binaryEvent = () => eventWith([yesNoMarket("m1", null, "0.235")]);

/** 体育/电竞赛盘 market（两队 + sportsMarketType）。 */
const teamMarket = (
  id: string,
  sportsMarketType: string,
  home: [string, string],
  away: [string, string],
): PredictionMarket =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    isResolved: false,
    sportsMarketType,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-h`, label: home[0], price: home[1] }),
      new OutcomeToken({ clobTokenId: `${id}-a`, label: away[0], price: away[1] }),
    ],
  });

/** 队伍资料（顺序 = gamma 原序；`alias` 电竞恒 null、网球是展示短名）。 */
const team = (
  name: string,
  extra: Partial<Omit<PredictionEventTeam, "name">> = {},
): PredictionEventTeam => ({
  name,
  alias: null,
  logo: `https://logos/${name}.png`,
  color: null,
  record: null,
  ...extra,
});

/** 挂 `games` tag 的赛事 event（game 卡的 gate）。 */
const gameEventWith = (
  markets: PredictionMarket[],
  tags: string[] = ["sports", "games"],
  live: Partial<LiveGameFields> = {},
  scoreboard: Partial<Pick<PredictionEventFields, "teams" | "score" | "period">> = {},
) =>
  new PredictionEvent({
    id: "g1",
    slug: "gbr-vs-ind",
    title: "England vs India",
    imageUrl: null,
    endDateIso: "2026-07-26T06:00:00Z",
    volume: 405150,
    volume24hr: 40000,
    liquidity: 100000,
    negRisk: false,
    tags,
    markets,
    ...live,
    ...scoreboard,
  });

describe("projectPredictionCard — game（moneyline 赛盘，ADR-0078）", () => {
  it("单-market 赛事 → kind=game，两队 title/tokenId/cents/chance 派生自 moneyline token", () => {
    const card = projectPredictionCard(
      gameEventWith([teamMarket("m", "moneyline", ["England", "0.855"], ["India", "0.145"])]),
    );
    expect(card?.kind).toBe("game");
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.title).toBe("England vs India");
    expect(card.outcomes.map((o) => o.title)).toEqual(["England", "India"]);
    expect(card.outcomes.map((o) => o.tokenId)).toEqual(["m-h", "m-a"]);
    expect(card.outcomes.map((o) => o.chance.toString())).toEqual(["0.855", "0.145"]);
    expect(card.outcomes.map((o) => o.cents.toFixed(0))).toEqual(["86", "15"]); // 0.855→86, 0.145→15
  });

  it("多-market 赛事 → **只投影 moneyline 决胜盘**（不误选 child_moneyline 分局盘）", () => {
    const card = projectPredictionCard(
      gameEventWith([
        teamMarket("g1", "child_moneyline", ["EDG", "0.4"], ["JDG", "0.6"]), // 分局盘（首个）
        teamMarket("g2", "child_moneyline", ["EDG", "0.5"], ["JDG", "0.5"]),
        teamMarket("ml", "moneyline", ["EDward Gaming", "0.35"], ["JD Gaming", "0.65"]), // 决胜盘
        teamMarket("tot", "totals", ["Over", "0.5"], ["Under", "0.5"]),
      ]),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    // 取的是 Match Winner（moneyline），非首个 child_moneyline
    expect(card.outcomes.map((o) => o.title)).toEqual(["EDward Gaming", "JD Gaming"]);
    expect(card.outcomes.map((o) => o.chance.toString())).toEqual(["0.35", "0.65"]);
  });

  it("挂 games tag 但无 moneyline 决胜盘（只分局/大小盘）→ null", () => {
    const card = projectPredictionCard(
      gameEventWith([
        teamMarket("g1", "child_moneyline", ["A", "0.5"], ["B", "0.5"]),
        teamMarket("tot", "totals", ["Over", "0.5"], ["Under", "0.5"]),
      ]),
    );
    expect(card).toBeNull();
  });

  /**
   * 🔴 卡 footer 要在「live 标记 / 开赛时间」之间选一条，判据是 domain 既有的 `isLiveGame`——它吃
   * `live/ended/startTime/endDate` 四分量。少搬一个（尤其 `startTimeIso`）不会有编译红：卡照样渲，
   * 只是把**未开赛**的比赛印成正在进行。故三个字段逐个钉死，且直接把卡喂给 `isLiveGame` 验闭环。
   */
  it("live 三分量原样搬到卡上，卡直接喂 isLiveGame 即得 footer 判据", () => {
    const card = projectPredictionCard(
      gameEventWith([teamMarket("m", "moneyline", ["NAVI", "0.62"], ["FaZe", "0.38"])], undefined, {
        live: true,
        ended: false,
        startTimeIso: "2026-07-26T05:00:00Z",
      }),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.live).toBe(true);
    expect(card.ended).toBe(false);
    expect(card.startTimeIso).toBe("2026-07-26T05:00:00Z");
    // 开赛后、截止前 = 进行中；开赛前 = 未开打（同一份谓词、同一张卡）
    expect(isLiveGame(card, new Date("2026-07-26T05:30:00Z"))).toBe(true);
    expect(isLiveGame(card, new Date("2026-07-26T04:30:00Z"))).toBe(false);
  });

  it("普通赛事 event 缺 live 三字段 → 卡上落缺省（false/false/null），不是 undefined", () => {
    const card = projectPredictionCard(
      gameEventWith([teamMarket("m", "moneyline", ["A", "0.5"], ["B", "0.5"])]),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.live).toBe(false);
    expect(card.ended).toBe(false);
    expect(card.startTimeIso).toBeNull();
  });

  it("队标 / 展示名按队名字符串对齐盘口两侧（PRD D7），`alias` 优先于队名", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [
          teamMarket(
            "m",
            "moneyline",
            ["Elina Svitolina", "0.68"],
            ["Jessica Bouzas Maneiro", "0.32"],
          ),
        ],
        undefined,
        undefined,
        {
          // 🔴 逐队不同的 logo/alias：两队同值时「把 teams[0] 广播给两侧」这类错映射恒绿
          teams: [
            team("Elina Svitolina", { alias: "E. Svitolina", logo: "https://logos/ukr.png" }),
            team("Jessica Bouzas Maneiro", { alias: "J. Maneiro", logo: "https://logos/esp.png" }),
          ],
        },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    // 展示名 = alias（官网紧凑卡实测印的就是它），**不是** gamma abbreviation 那个小写代号
    expect(card.outcomes.map((o) => o.title)).toEqual(["E. Svitolina", "J. Maneiro"]);
    expect(card.outcomes.map((o) => o.logoUrl)).toEqual([
      "https://logos/ukr.png",
      "https://logos/esp.png",
    ]);
  });

  it("`alias` 缺失（电竞队实测恒 null）→ 展示名落回队名", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Liquid", "0.98"], ["9INE", "0.02"])],
        undefined,
        undefined,
        { teams: [team("Liquid"), team("9INE")] },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.title)).toEqual(["Liquid", "9INE"]);
  });

  /**
   * 🔴 这条守的是本仓复发四次的「卡片静默消失」陷阱：队伍资料对不上盘口两侧时，**逐项降级但卡照出**。
   * 断言里那句 `card !== null` 才是主角，队标/比分为空只是附带。
   */
  it("队名与盘口两侧对不上 → 无队标、无比分、名字退回 outcome 串，**但卡仍被投影出来**", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["EDward Gaming", "0.35"], ["JD Gaming", "0.65"])],
        undefined,
        undefined,
        // 队伍资料是另一场比赛的（对齐键是队名字符串，不是 id）
        { teams: [team("Lakers"), team("Celtics")], score: "2-1", period: "3/3" },
      ),
    );
    expect(card).not.toBeNull();
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.title)).toEqual(["EDward Gaming", "JD Gaming"]);
    expect(card.outcomes.map((o) => o.logoUrl)).toEqual([null, null]);
    expect(card.outcomes.map((o) => o.score)).toEqual([null, null]);
    // 赛程进度不经队伍对齐 ⇒ 它照出（逐项独立降级，不是一挂全挂）
    expect(card.gameNumber).toBe(3);
  });

  it("队标缺失（`logo` 为 null）→ 该侧 logoUrl 为 null，另一侧不受牵连", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Nemiga", "0.1"], ["GenOne", "0.9"])],
        undefined,
        undefined,
        { teams: [team("Nemiga", { logo: null }), team("GenOne")] },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.logoUrl)).toEqual([null, "https://logos/GenOne.png"]);
  });

  it("有 moneyline 结构但无 games tag → 不当 game（回退 unsupported → null）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Lakers", "0.5"], ["Celtics", "0.5"])],
        ["sports"], // 无 games tag
      ),
    );
    expect(card).toBeNull();
  });
});

/**
 * 三向盘（足球 Draw，票 04）。上游把三向写成**三条 Yes/No 腿**（`sportsMarketType: "moneyline"`），
 * 腿名在 `groupItemTitle`：两条是队名逐字、一条是 `Draw (A vs. B)`。夹具照 2026-08-06 实测的
 * `j2100-iwa-ven-2026-03-08` 抄（gamma `/events/pagination?tag_slug=soccer`）。
 */
describe("projectPredictionCard — 三向盘（足球 Draw，票 04）", () => {
  const IWAKI = "Iwaki FC";
  const KOFU = "Ventforet Kōfu";

  /** 一条 Yes/No 的 moneyline 腿（三向盘的一支）。 */
  const legMarket = (id: string, groupItemTitle: string, yesPrice: string): PredictionMarket =>
    new PredictionMarket({
      id,
      conditionId: `0x${id}`,
      groupItemTitle,
      sportsMarketType: "moneyline",
      tokens: [
        new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yesPrice }),
        // No 侧投影时丢弃：三向的每支只有 Yes 侧是「这一支赢」，No 侧是「这一支不赢」
        new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
      ],
      isResolved: false,
    });

  const threeWayLegs = () => [
    legMarket("l-iwaki", IWAKI, "0.505"),
    legMarket("l-draw", `Draw (${IWAKI} vs. ${KOFU})`, "0.4905"),
    legMarket("l-kofu", KOFU, "0.4905"),
  ];

  const soccerCard = (
    markets: PredictionMarket[] = threeWayLegs(),
    teams = [team(IWAKI), team(KOFU)],
  ) => projectPredictionCard(gameEventWith(markets, undefined, undefined, { teams }));

  const gameCardOf = (...args: Parameters<typeof soccerCard>) => {
    const card = soccerCard(...args);
    if (card?.kind !== "game") throw new Error("expected game");
    return card;
  };

  it("三条 Yes/No 腿 → 两队 tuple + `draw` 独立字段（Draw **不进 `outcomes`**）", () => {
    const card = gameCardOf();

    expect(card.outcomes.map((o) => o.title)).toEqual([IWAKI, KOFU]);
    expect(card.outcomes).toHaveLength(2);
    expect(card.draw).not.toBeNull();
    expect(card.draw?.tokenId).toBe("l-draw-y");
  });

  it("每支取 **Yes 侧**价、丢弃 No 侧（业务选择归投影，ACL 不做）", () => {
    const card = gameCardOf();

    expect(card.outcomes.map((o) => o.tokenId)).toEqual(["l-iwaki-y", "l-kofu-y"]);
    expect(card.outcomes.map((o) => o.chance.toString())).toEqual(["0.505", "0.4905"]);
    expect(card.draw?.chance.toString()).toBe("0.4905");
    expect(card.draw?.cents.toString()).toBe("49.05");
  });

  /**
   * 🔴 定序取 `teams[]` 顺序、**不是 gamma market 顺序**：上游把 Draw 排在两队中间，跟着 market 序
   * 走一旦上游改序（或某队腿缺席）就会把 Draw 印成一支队。
   */
  it("定序按 `teams[]`（上游 market 序被打乱也不影响两队次序）", () => {
    const shuffled = [threeWayLegs()[2]!, threeWayLegs()[0]!, threeWayLegs()[1]!];
    expect(gameCardOf(shuffled).outcomes.map((o) => o.title)).toEqual([IWAKI, KOFU]);
  });

  it("展示名回落链 `alias → name`（足球实测 32/36 队没有 alias）", () => {
    expect(
      gameCardOf(threeWayLegs(), [team(IWAKI, { alias: "IWA" }), team(KOFU)]).outcomes,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ title: "IWA" })]));
    // ⛔ 绝不落回腿的 token label（那是 `"Yes"`）
    expect(gameCardOf().outcomes.map((o) => o.title)).not.toContain("Yes");
  });

  it("🔴 两队都匹不上（`teams` 为空 / 是另一场的）→ **整场不出卡**（不硬取前两条腿）", () => {
    expect(soccerCard(threeWayLegs(), [])).toBeNull();
    expect(soccerCard(threeWayLegs(), [team("Lakers"), team("Celtics")])).toBeNull();
  });

  it("只有 Draw 腿匹不上（上游没挂平局盘）→ 仍出**两向卡**，`draw` 为 null", () => {
    const noDraw = threeWayLegs().filter((m) => m.id !== "l-draw");
    const card = gameCardOf(noDraw);

    expect(card.outcomes.map((o) => o.title)).toEqual([IWAKI, KOFU]);
    expect(card.draw).toBeNull();
  });

  it("一队腿缺席（配不出两侧）→ 不出卡：半张三向卡表达不出「缺的是谁」", () => {
    expect(soccerCard([threeWayLegs()[0]!, threeWayLegs()[1]!])).toBeNull();
  });

  /** 判据按**结构**（腿是 Yes/No + `groupItemTitle` 配得上队名），不按联赛白名单。 */
  it("两队形态的决胜盘（NFL/电竞）不受影响：`draw` 恒 null", () => {
    const card = projectPredictionCard(
      gameEventWith([teamMarket("m", "moneyline", ["NAVI", "0.62"], ["FaZe", "0.38"])]),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.draw).toBeNull();
    expect(card.outcomes.map((o) => o.title)).toEqual(["NAVI", "FaZe"]);
  });

  /** 队标 / 比分 / 战绩 / 队色这些逐队资料照旧按队归位（三向只换了「腿从哪来」）。 */
  it("队标 / 比分按队归位（Draw 不参与对位）", () => {
    const card = gameCardOf(threeWayLegs(), [
      team(IWAKI, { logo: "https://logos/iwaki.png", record: "3-1-2" }),
      team(KOFU, { logo: "https://logos/kofu.png" }),
    ]);

    expect(card.outcomes.map((o) => o.logoUrl)).toEqual([
      "https://logos/iwaki.png",
      "https://logos/kofu.png",
    ]);
    expect(card.outcomes.map((o) => o.record)).toEqual(["3-1-2", null]);
  });

  /**
   * 🔴 **存量缺陷的闸**（票 04「顺带修存量」）：Yes/No 腿也满足 `isMoneyline` ⇒ 旧代码把足球两侧印成
   * `Yes` / `No`。**网格方卡与行式卡读的是同一个 `outcomes[].title`** ⇒ 判据钉在两张卡共用的这条
   * 列表投影上（`projectPredictionCards` 就是各浏览面网格的入口）。
   */
  it("网格方卡走的列表投影同样出队名，⛔ 不再印 `Yes` / `No`", () => {
    const [card] = projectPredictionCards([
      gameEventWith(threeWayLegs(), undefined, undefined, { teams: [team(IWAKI), team(KOFU)] }),
    ]);
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.title)).toEqual([IWAKI, KOFU]);
    expect(card.outcomes.map((o) => o.cents.toString())).toEqual(["50.5", "49.05"]);
  });

  /**
   * 🔴 **「不是赛盘」与「是赛盘但坏了」必须分得开**：`games` tag 也挂在兄弟衍生 event 上（实测「长得
   * 像 game 盘」的信号在它们身上全为真），**单腿**的那些照旧回落 binary/multi——一律不出卡会让它们在
   * Trending / 搜索 / 其余品类网格里整片静默消失。
   */
  it("挂 games tag 的**单腿** Yes/No 盘（兄弟衍生 event）→ 照旧回落 binary 卡，不被三向那条闸误杀", () => {
    const sibling = gameEventWith([legMarket("solo", "Will there be a red card?", "0.3")]);
    expect(projectPredictionCard(sibling)?.kind).toBe("binary");
  });

  /**
   * 🔴 两队**同名**（实测坏数据场 `Odisha FC vs. Odisha FC`）：一条腿只能配一次，否则两侧配到同一条腿
   * ⇒ 卡上「自己打自己」（两侧同 token、同价、同链接），比不出卡更难发现。
   */
  it("两队同名但只有一条队腿 → 配不齐两侧 ⇒ 不出卡（⛔ 不把同一条腿印两遍）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [
          legMarket("l-odisha", "Odisha FC", "0.5"),
          legMarket("l-draw", "Draw (Odisha FC vs. Odisha FC)", "0.3"),
        ],
        undefined,
        undefined,
        { teams: [team("Odisha FC"), team("Odisha FC")] },
      ),
    );
    expect(card).toBeNull();
  });

  it("SPREAD / TOTAL 两列照旧（足球实测这两档仍是队名 / Over-Under 两侧，不是 Yes/No 腿）", () => {
    const withLines = [
      ...threeWayLegs(),
      new PredictionMarket({
        id: "sp",
        conditionId: "0xsp",
        groupItemTitle: null,
        sportsMarketType: "spreads",
        line: -1.5,
        mainLineRank: { competitive: 0.99 },
        tokens: [
          new OutcomeToken({ clobTokenId: "sp-a", label: IWAKI, price: "0.44" }),
          new OutcomeToken({ clobTokenId: "sp-b", label: KOFU, price: "0.56" }),
        ],
        isResolved: false,
      }),
    ];
    const card = gameCardOf(withLines);

    expect(card.spread?.map((side) => side.title)).toEqual([IWAKI, KOFU]);
    expect(card.spread?.map((side) => side.line.toString())).toEqual(["-1.5", "1.5"]);
  });
});

/**
 * SPREAD / TOTAL 两列（票 03，PRD B1/B2/D4）。
 *
 * 夹具是**录制的 `mlb-laa-bal-2026-08-06`**（gamma `/events/pagination?tag_slug=mlb`，2026-08-06 采）：
 * 队名 / `line` / `competitive` / 两侧 `outcomes` 的顺序逐条照抄。主线选取本身在 `gameOdds.test.ts`，
 * 这里只验**投影出来的两列长什么样**。
 */
describe("projectPredictionCard — game 的 SPREAD / TOTAL 两列（票 03）", () => {
  /** 带线值与排序键的赛盘 market（两侧顺序照上游原样传）。 */
  const lineMarket = (
    id: string,
    sportsMarketType: string,
    line: number,
    competitive: number,
    sides: [[string, string], [string, string]],
  ): PredictionMarket =>
    new PredictionMarket({
      id,
      conditionId: `0x${id}`,
      groupItemTitle: null,
      sportsMarketType,
      line,
      mainLineRank: { competitive, volume: 1, liquidity: 1 },
      tokens: sides.map(
        ([label, price], index) =>
          new OutcomeToken({ clobTokenId: `${id}-${index}`, label, price }),
      ),
      isResolved: false,
    });

  const ANGELS = "Los Angeles Angels";
  const ORIOLES = "Baltimore Orioles";

  /** 实测那场的三档（`spreads` 与 `totals` 各多挂一条非主线候选）。 */
  const laaBalMarkets = () => [
    teamMarket("3260894", "moneyline", [ANGELS, "0.365"], [ORIOLES, "0.635"]),
    // 主线（comp 0.99937）：`outcomes[0]` = 吃 `line` 的被让分方 = Orioles
    lineMarket("3366486", "spreads", -1.5, 0.9993753903810119, [
      [ORIOLES, "0.475"],
      [ANGELS, "0.525"],
    ]),
    lineMarket("3366499", "spreads", -2.5, 0.9833808634083981, [
      [ORIOLES, "0.37"],
      [ANGELS, "0.63"],
    ]),
    lineMarket("3366487", "totals", 10.5, 0.9957927755234136, [
      ["Over", "0.435"],
      ["Under", "0.565"],
    ]),
    // 主线（comp 0.99998）——**不是**数组里的第一条 `totals`
    lineMarket("3366502", "totals", 9.5, 0.9999750006249843, [
      ["Over", "0.505"],
      ["Under", "0.495"],
    ]),
  ];

  const laaBalCard = (markets = laaBalMarkets()) => {
    const card = projectPredictionCard(
      gameEventWith(markets, undefined, undefined, {
        teams: [team(ANGELS, { alias: "Angels" }), team(ORIOLES, { alias: "Orioles" })],
      }),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card;
  };

  it("SPREAD 列印**队短名 + 带符号线值**：被让分方吃 `line`、另一侧取相反数", () => {
    const card = laaBalCard();

    expect(card.spread?.map((side) => side.title)).toEqual(["Orioles", "Angels"]);
    expect(card.spread?.map((side) => side.line.toString())).toEqual(["-1.5", "1.5"]);
    // 两侧各订各的 token（不是同一个 id 印两遍）
    expect(card.spread?.map((side) => side.tokenId)).toEqual(["3366486-0", "3366486-1"]);
    // 主线是 comp 最高那条（-1.5），不是数组里另一条 -2.5
    expect(card.spread?.map((side) => side.cents.toString())).toEqual(["47.5", "52.5"]);
  });

  it("TOTAL 列两侧**按 label 定位**（Over/Under），线值两侧同值", () => {
    const card = laaBalCard();

    expect(card.total?.map((side) => side.side)).toEqual(["over", "under"]);
    expect(card.total?.map((side) => side.line.toString())).toEqual(["9.5", "9.5"]);
    expect(card.total?.map((side) => side.cents.toString())).toEqual(["50.5", "49.5"]);
  });

  it("🔴 上游把 Under 排在前面 → 仍按 label 归位（靠 index 会把两侧的价印反）", () => {
    const flipped = laaBalMarkets().filter((m) => m.id !== "3366502");
    flipped.push(
      lineMarket("3366502", "totals", 9.5, 0.9999750006249843, [
        ["Under", "0.495"],
        ["Over", "0.505"],
      ]),
    );
    const card = laaBalCard(flipped);

    expect(card.total?.map((side) => side.side)).toEqual(["over", "under"]);
    expect(card.total?.map((side) => side.cents.toString())).toEqual(["50.5", "49.5"]);
  });

  it("队伍资料对不上 → 让分格退回盘口 label（网球让分盘的 label 本来就是姓氏）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [
          teamMarket("ml", "moneyline", ["Gijs Brouwer", "0.245"], ["Yanki Erel", "0.755"]),
          lineMarket("3348222", "tennis_set_handicap", -1.5, 0.9996001599360256, [
            ["Erel", "0.52"],
            ["Brouwer", "0.48"],
          ]),
        ],
        undefined,
        undefined,
        { teams: [team("Gijs Brouwer"), team("Yanki Erel")] },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.spread?.map((side) => side.title)).toEqual(["Erel", "Brouwer"]);
    expect(card.spread?.map((side) => side.line.toString())).toEqual(["-1.5", "1.5"]);
  });

  it("缺档 → 该列 null（壳据此印 `—` 且那两格不是链接）；只缺一档不牵连另一档", () => {
    const onlyTotals = laaBalMarkets().filter((m) => m.sportsMarketType !== "spreads");
    const card = laaBalCard(onlyTotals);

    expect(card.spread).toBeNull();
    expect(card.total).not.toBeNull();
    // 整场只有 moneyline（NFL 实测 29/30 行就是这个形态）⇒ 两列一起缺，卡照出
    const mlOnly = laaBalCard([laaBalMarkets()[0]!]);
    expect(mlOnly.spread).toBeNull();
    expect(mlOnly.total).toBeNull();
  });

  it("有该档但缺线值 → 整列缺（格上要印的就是线值，印不出来就别装作有）", () => {
    const noLine = [
      laaBalMarkets()[0]!,
      new PredictionMarket({
        id: "3366486",
        conditionId: "0x3366486",
        groupItemTitle: null,
        sportsMarketType: "spreads",
        mainLineRank: { competitive: 0.99 },
        tokens: [
          new OutcomeToken({ clobTokenId: "a", label: ORIOLES, price: "0.475" }),
          new OutcomeToken({ clobTokenId: "b", label: ANGELS, price: "0.525" }),
        ],
        isResolved: false,
      }),
    ];

    expect(laaBalCard(noLine).spread).toBeNull();
  });

  it("线值为 `0` 是合法档位（`O/U 0.5` 那一族的邻居）——不许被当成「没有线」", () => {
    const zeroLine = [
      laaBalMarkets()[0]!,
      lineMarket("z", "totals", 0, 0.9, [
        ["Over", "0.5"],
        ["Under", "0.5"],
      ]),
    ];

    expect(laaBalCard(zeroLine).total?.map((side) => side.line.toString())).toEqual(["0", "0"]);
  });
});

/**
 * `score` / `period` 的白名单解析（PRD D8）。夹具是**真实抓到的三种形态**，不是编的：
 * esports `000-000|2-1|Bo3` + `3/3`、mlb `0-0` + `Top 1st`、网球 `6-2, 5-7, 0-4` + `S3`。
 *
 * 「只在进行中才印」那半条判据**不在这一层**——它要 `now`，投影里没有时钟（票 01 决策：不给
 * `projectPredictionCard` 加 `now`）。那条断言在壳的 `GameCard.test.tsx`。
 */
describe("projectPredictionCard — game 的比分 / 赛程进度白名单（PRD D8）", () => {
  const scoreboardCard = (score: string | null, period: string | null) => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Yakult Brothers", "0.62"], ["Rune Eaters", "0.38"])],
        undefined,
        undefined,
        { teams: [team("Yakult Brothers"), team("Rune Eaters")], score, period },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card;
  };

  it("esports `x|a-b|BoN` → 解**中段**（首段是回合分、末段是赛制）", () => {
    const card = scoreboardCard("000-000|2-1|Bo3", "3/3");
    expect(card.outcomes.map((o) => o.score)).toEqual(["2", "1"]);
    expect(card.gameNumber).toBe(3);
  });

  it("mlb `a-b` → 两队各解一位；`period` 非 `n/m` → 无赛程序号", () => {
    const card = scoreboardCard("0-0", "Top 1st");
    expect(card.outcomes.map((o) => o.score)).toEqual(["0", "0"]);
    expect(card.gameNumber).toBeNull();
  });

  it("🔴 网球逗号分列（未命中白名单）→ 比分为空：不抛错、不落 0、不猜", () => {
    const card = scoreboardCard("6-2, 5-7, 0-4", "S3");
    expect(card.outcomes.map((o) => o.score)).toEqual([null, null]);
    expect(card.gameNumber).toBeNull();
  });

  it("网球当前盘 `a-b`（live 实测形态）→ 命中单段式", () => {
    expect(scoreboardCard("1-3", "S1").outcomes.map((o) => o.score)).toEqual(["1", "3"]);
  });

  it("无 `score` / `period`（普通赛事盘）→ 两项都为空", () => {
    const card = scoreboardCard(null, null);
    expect(card.outcomes.map((o) => o.score)).toEqual([null, null]);
    expect(card.gameNumber).toBeNull();
  });

  /**
   * 比分两位是**位置对位**（第一位属 `teams[0]`）——恰两队时这层对位才成立。多于两队的 `teams`
   * 无法判断哪两位属谁，硬对位就是「印了个错数字且没有红灯」。
   */
  it("`teams` 不是恰两队 → 比分整列为空（位置对位不成立时不硬猜）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Liquid", "0.5"], ["9INE", "0.5"])],
        undefined,
        undefined,
        { teams: [team("Liquid"), team("9INE"), team("Spare")], score: "2-1", period: "3/3" },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.score)).toEqual([null, null]);
  });

  /**
   * 🔴 比分是**整列的**：一侧对不上 ⇒ 两侧一起清空。半列比分会让两行错位，而「缺的是谁的」这条信息
   * 卡上表达不出来。这条不变量归投影（壳只剩「进行中才印」那半条，它要 `now`）。
   */
  it("只有一队对得上盘口（另一队资料错）→ 两侧比分一起清空，不出半列", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["NAVI", "0.62"], ["FaZe", "0.38"])],
        undefined,
        undefined,
        { teams: [team("NAVI"), team("Ghost Gaming")], score: "2-1", period: "3/3" },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.score)).toEqual([null, null]);
    // 对得上的那一队照样拿到队标（逐项独立降级，只有比分是成对的）
    expect(card.outcomes.map((o) => o.logoUrl)).toEqual(["https://logos/NAVI.png", null]);
  });

  /** 比分两位按 `teams` 原序对位，而 token 顺序与 teams 顺序**各自**保 gamma 原序、不保证同序。 */
  it("token 顺序与 `teams` 顺序相反 → 比分仍按队归位（不是按盘口下标）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Rune Eaters", "0.38"], ["Yakult Brothers", "0.62"])],
        undefined,
        undefined,
        {
          teams: [team("Yakult Brothers"), team("Rune Eaters")],
          score: "000-000|1-0|Bo3",
          period: "2/3",
        },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    // 盘口首位是 Rune Eaters（teams 里的第二队）⇒ 它拿到的是第二位比分 `0`
    expect(card.outcomes.map((o) => [o.title, o.score])).toEqual([
      ["Rune Eaters", "0"],
      ["Yakult Brothers", "1"],
    ]);
  });
});

/**
 * 战绩（行式赛事卡 D5）。判据归投影：**全零占位视同没有**——上游对没有战绩概念的项目（电竞 / 网球）
 * 填的就是 `"0-0"` / `"0-0-0"`，照印会在每一行队名后挂两个恒零的数字。
 */
describe("projectPredictionCard — game 的战绩（`0-0` / `0-0-0` 视同无）", () => {
  const recordCard = (home: string | null, away: string | null) => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["Panthers", "0.53"], ["Cardinals", "0.47"])],
        undefined,
        undefined,
        {
          teams: [team("Panthers", { record: home }), team("Cardinals", { record: away })],
        },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card;
  };

  it("真战绩原样带上卡（两侧各判各的）", () => {
    // 两侧取值不同：同值夹具会让「把 teams[0] 广播给两侧」恒绿
    expect(recordCard("8-9-0", "3-14-0").outcomes.map((o) => o.record)).toEqual([
      "8-9-0",
      "3-14-0",
    ]);
  });

  it("两段 / 三段全零占位（`0-0` / `0-0-0`）→ 视同没有", () => {
    expect(recordCard("0-0", "0-0-0").outcomes.map((o) => o.record)).toEqual([null, null]);
  });

  it("🔴 一侧占位一侧真战绩 → **只清占位那侧**（战绩不是成对的，与比分不同）", () => {
    expect(recordCard("0-0", "61-53").outcomes.map((o) => o.record)).toEqual([null, "61-53"]);
  });

  it("上游没给 / 队伍对不上 → null（不印那一格）", () => {
    expect(recordCard(null, null).outcomes.map((o) => o.record)).toEqual([null, null]);
  });

  it("非全零但含 0 的真战绩（`0-3`）不被误伤", () => {
    expect(recordCard("0-3", "3-0").outcomes.map((o) => o.record)).toEqual(["0-3", "3-0"]);
  });
});

/**
 * 队品牌色按钮的**撞色回退 + 明度钳制**（PRD D10 / D11）。夹具是官方在野实测抓到的三对，不是编的：
 * 官方六张卡撞色两次，两次的形态还不一样（全等 / 两个深蓝）。
 */
describe("projectPredictionCard — game 的队色（PRD D10 / D11）", () => {
  const coloredCard = (colorA: string | null, colorB: string | null) => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["PlayTime", "0.5"], ["Team Resilience", "0.5"])],
        undefined,
        undefined,
        {
          teams: [team("PlayTime", { color: colorA }), team("Team Resilience", { color: colorB })],
        },
      ),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card;
  };

  /** `oklch(L C H)` 串里的明度（钳制断言只关心这一位，彩度/色相原样跟随队色）。 */
  const lightnessOf = (css: string): number => Number(/^oklch\(([\d.]+) /.exec(css)?.[1]);

  it("两队色全等（`#f54336` × 2）→ **两侧一起**回退中性，不是只退一侧", () => {
    expect(coloredCard("#f54336", "#f54336").outcomes.map((o) => o.accent)).toEqual([null, null]);
  });

  it("两个深蓝（`#134F89` / `#364B88`，色相差测不出来）→ 两侧一起回退中性", () => {
    expect(coloredCard("#134F89", "#364B88").outcomes.map((o) => o.accent)).toEqual([null, null]);
  });

  it("绿 vs 蓝（`#107040` / `#3e7fe0`）→ 两侧各留自己的队色", () => {
    const accents = coloredCard("#107040", "#3e7fe0").outcomes.map((o) => o.accent);
    // 遮罩底色 = gamma 原样队色（只归一化大小写；PRD D11 明文「底色遮罩不受钳制」）
    expect(accents.map((a) => a?.surface)).toEqual(["#107040", "#3e7fe0"]);
  });

  it("一侧缺队色 / 认不出的形态 → **只有该侧**中性，另一侧照上色", () => {
    expect(coloredCard(null, "#3e7fe0").outcomes.map((o) => o.accent?.surface ?? null)).toEqual([
      null,
      "#3e7fe0",
    ]);
    expect(coloredCard("rgb(16,112,64)", "#3e7fe0").outcomes.map((o) => o.accent)).toEqual([
      null,
      coloredCard(null, "#3e7fe0").outcomes[1].accent,
    ]);
  });

  it("队伍资料对不上盘口两侧 → 两侧都没队色（卡照出）", () => {
    const card = projectPredictionCard(
      gameEventWith(
        [teamMarket("m", "moneyline", ["EDward Gaming", "0.35"], ["JD Gaming", "0.65"])],
        undefined,
        undefined,
        { teams: [team("Lakers", { color: "#107040" }), team("Celtics", { color: "#3e7fe0" })] },
      ),
    );
    expect(card).not.toBeNull();
    if (card?.kind !== "game") throw new Error("expected game");
    expect(card.outcomes.map((o) => o.accent)).toEqual([null, null]);
  });

  /**
   * 🔴 钳的是**字色**、且两个主题各钳一头（PRD D11）：深蓝 `#134F89`（OKLCH L≈0.423）当字色在黑底上
   * 实测不可读 ⇒ 暗色档抬到下限；亮色档它本就够深，原样不动。
   */
  it("深色队色：暗色主题字色抬到明度下限，亮色主题原样，遮罩底色两头都不动", () => {
    const [navy] = coloredCard("#134F89", "#107040").outcomes;
    expect(navy.accent).not.toBeNull();
    expect(lightnessOf(navy.accent!.textDark)).toBeCloseTo(0.68, 4);
    expect(lightnessOf(navy.accent!.textLight)).toBeCloseTo(0.423, 3);
    expect(navy.accent!.surface).toBe("#134f89");
  });

  it("亮色队色（黄 `#ffd400`）：亮色主题字色压到明度上限，暗色主题原样", () => {
    const [yellow] = coloredCard("#ffd400", "#107040").outcomes;
    expect(yellow.accent).not.toBeNull();
    expect(lightnessOf(yellow.accent!.textLight)).toBeCloseTo(0.62, 4);
    // 它已在暗色下限之上 ⇒ 暗色档一点不动（钳制是**单向**的，不是把两档都拉到常数）
    expect(lightnessOf(yellow.accent!.textDark)).toBeCloseTo(0.8809, 3);
  });
});

/**
 * footer 那格联赛 / 项目名的**归属 slug**（PRD D13，票 06）。名册与显示名分居两处是有意的：slug 名册
 * 是 registry 的既有事实（sports/esports 两面的侧栏档），显示名只在壳（Lingui）——**故这里只测「挑中
 * 哪个 slug」，「印成什么字」在壳的 parity 闸**。
 */
describe("projectPredictionCard — game 的联赛 / 项目归属（PRD D13）", () => {
  const leagueOf = (tags: string[]): string | null => {
    const card = projectPredictionCard(
      gameEventWith([teamMarket("m", "moneyline", ["NAVI", "0.62"], ["FaZe", "0.38"])], tags),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card.leagueSlug;
  };

  it("电竞：挑中项目 tag（`dota-2`），父 `esports` / `games` 不当归属", () => {
    expect(leagueOf(["esports", "games", "dota-2"])).toBe("dota-2");
  });

  it("体育：挑中联赛 tag（`mlb`）", () => {
    expect(leagueOf(["sports", "games", "mlb"])).toBe("mlb");
  });

  it("只有父 tag、无在册联赛档 → null（壳据此不印这一格）", () => {
    expect(leagueOf(["sports", "games"])).toBeNull();
  });

  it("项目 tag 不在册（`handball` 未策展）→ null（不回落成读不懂的裸 slug，那条判据在壳）", () => {
    expect(leagueOf(["sports", "games", "handball"])).toBeNull();
  });

  /**
   * 🔴 归属定序取的是**名册序**不是 event 的 tag 序：gamma tag 顺序不保证稳定，跟着它挑 = 同一场比赛
   * 两次响应可能印不同联赛。同 hotTopics D4 的「固定迭代序」。
   */
  it("同时命中两个在册档 → 按名册序取首个（`mls` 在 `ucl` 前），不随 event 的 tag 序漂", () => {
    expect(leagueOf(["games", "sports", "ucl", "mls"])).toBe("mls");
  });
});

describe("projectPredictionCard — game 的已完赛派生 `finished`（票 09）", () => {
  /** 决胜盘 + 该腿的 `closed`（判据要读的那一位）。 */
  const resolvableMoneyline = (isResolved: boolean): PredictionMarket =>
    new PredictionMarket({
      id: "ml",
      conditionId: "0xml",
      groupItemTitle: null,
      sportsMarketType: "moneyline",
      tokens: [
        new OutcomeToken({ clobTokenId: "ml-h", label: "NAVI", price: isResolved ? "1" : "0.62" }),
        new OutcomeToken({ clobTokenId: "ml-a", label: "FaZe", price: isResolved ? "0" : "0.38" }),
      ],
      isResolved,
    });

  const finishedOf = (isResolved: boolean, live: Partial<LiveGameFields> = {}): boolean => {
    const card = projectPredictionCard(
      gameEventWith([resolvableMoneyline(isResolved)], undefined, live),
    );
    if (card?.kind !== "game") throw new Error("expected game");
    return card.finished;
  };

  it("决胜盘已 closed（`ended` 键缺席）→ `finished=true`（派生落投影，壳只 filter）", () => {
    expect(finishedOf(true)).toBe(true);
  });

  it("决胜盘还在收单 → `finished=false`", () => {
    expect(finishedOf(false)).toBe(false);
  });

  it("`ended=true` 但盘还在收单 → `finished=true`（两条判据是 `或`）", () => {
    expect(finishedOf(false, { ended: true })).toBe(true);
  });

  /**
   * 🔴 **非-game 事件不受本判据影响**：`finished` 只存在于 game 卡上，已完赛的 futures / props 照旧
   * 出卡（壳的方卡区不做这一层过滤，见 `splitGameSurfaceCards`）。这条夹具**只能手造**——线上的
   * futures 事件不会同时挂 `ended=true` 与已结算腿。
   */
  it("非-game 事件（无 `games` tag）`ended=true` + 全腿 closed → 照旧出 binary 卡", () => {
    const card = projectPredictionCard(
      new PredictionEvent({
        id: "f1",
        slug: "world-cup-winner",
        title: "World Cup Winner",
        imageUrl: null,
        endDateIso: "2026-07-26T06:00:00Z",
        volume: 1000,
        volume24hr: 0,
        liquidity: 0,
        negRisk: false,
        tags: ["sports"],
        ended: true,
        markets: [
          new PredictionMarket({
            id: "f-m",
            conditionId: "0xf-m",
            groupItemTitle: null,
            tokens: [
              new OutcomeToken({ clobTokenId: "f-y", label: "Yes", price: "1" }),
              new OutcomeToken({ clobTokenId: "f-n", label: "No", price: "0" }),
            ],
            isResolved: true,
          }),
        ],
      }),
    );

    expect(card?.kind).toBe("binary");
  });
});

describe("projectPredictionCard — binary", () => {
  it("binary event → kind=binary 卡片（chance / cents 派生自 Yes token）", () => {
    const card = projectPredictionCard(binaryEvent());
    expect(card?.kind).toBe("binary");
    if (card?.kind !== "binary") throw new Error("expected binary");
    expect(card.slug).toBe("who-wins");
    expect(card.imageUrl).toBe("https://img/x.png");
    expect(card.yesChance.toString()).toBe("0.235");
    expect(card.yesCents.toFixed(0)).toBe("24");
    expect(card.noCents.toFixed(0)).toBe("77"); // (1 - 0.235) * 100 = 76.5 → 77
    expect(card.volume.toFixed(0)).toBe("5000000");
    expect(card.endDateIso).toBe("2026-07-20T00:00:00Z");
  });
});

describe("projectPredictionCard — multi", () => {
  it("multi event → kind=multi，每行 = groupItemTitle + Yes 价，按 chance 降序", () => {
    const card = projectPredictionCard(
      eventWith([
        yesNoMarket("a", "Argentina", "0.30"),
        yesNoMarket("b", "Spain", "0.52"),
        yesNoMarket("c", "France", "0.11"),
      ]),
    );
    expect(card?.kind).toBe("multi");
    if (card?.kind !== "multi") throw new Error("expected multi");
    expect(card.title).toBe("Who wins?");
    expect(card.outcomes.map((o) => o.title)).toEqual(["Spain", "Argentina", "France"]);
    expect(card.outcomes.map((o) => o.chance.toString())).toEqual(["0.52", "0.3", "0.11"]);
    // marketId 透传（by-label 定位，非 index）
    expect(card.outcomes[0]!.marketId).toBe("b");
  });

  it("不归一化：各行 Yes 价按实保留，不 rescale 到和为 100%", () => {
    const card = projectPredictionCard(
      eventWith([yesNoMarket("a", "A", "0.60"), yesNoMarket("b", "B", "0.60")]),
    );
    if (card?.kind !== "multi") throw new Error("expected multi");
    // 两行和 = 1.2 ≠ 1，读端不动
    expect(card.outcomes.map((o) => o.chance.toString())).toEqual(["0.6", "0.6"]);
  });

  it("groupItemTitle=null 的腿无法命名 → 守卫跳过该行（其余保留）", () => {
    const card = projectPredictionCard(
      eventWith([yesNoMarket("a", "Named", "0.4"), yesNoMarket("b", null, "0.9")]),
    );
    if (card?.kind !== "multi") throw new Error("expected multi");
    expect(card.outcomes.map((o) => o.title)).toEqual(["Named"]);
  });

  it("multi 但所有腿 groupItemTitle=null（退化）→ 无可渲染行 → null", () => {
    const card = projectPredictionCard(
      eventWith([yesNoMarket("a", null, "0.4"), yesNoMarket("b", null, "0.9")]),
    );
    expect(card).toBeNull();
  });
});

describe("projectPredictionCard — paletteIndex（稳定视觉身份）", () => {
  it("绑 Gamma 原始位次，**不是**排序后的名次——排序后仍指向原候选", () => {
    const card = projectPredictionCard(
      eventWith([
        yesNoMarket("a", "Argentina", "0.30"), // 原始位次 0
        yesNoMarket("b", "Spain", "0.52"), // 原始位次 1
        yesNoMarket("c", "France", "0.11"), // 原始位次 2
      ]),
    );
    if (card?.kind !== "multi") throw new Error("expected multi");

    // 行按 chance 降序（Spain 第一），但 Spain 的色板索引仍是它的原始位次 1
    expect(card.outcomes.map((o) => o.title)).toEqual(["Spain", "Argentina", "France"]);
    expect(card.outcomes.map((o) => o.paletteIndex)).toEqual([1, 0, 2]);
  });

  it("名次交叉后颜色不变——WS 实时价跳动是必然事件，绑名次会让线闪色", () => {
    const before = projectPredictionCard(
      eventWith([yesNoMarket("a", "A", "0.60"), yesNoMarket("b", "B", "0.40")]),
    );
    // 同一批候选，A/B 概率互换（B 反超）
    const after = projectPredictionCard(
      eventWith([yesNoMarket("a", "A", "0.40"), yesNoMarket("b", "B", "0.60")]),
    );
    if (before?.kind !== "multi" || after?.kind !== "multi") throw new Error("expected multi");

    const paletteOf = (card: typeof before, title: string) =>
      card.outcomes.find((o) => o.title === title)?.paletteIndex;

    // 名次翻转（A 从第一跌到第二），但两者的色板索引恒定
    expect(before.outcomes.map((o) => o.title)).toEqual(["A", "B"]);
    expect(after.outcomes.map((o) => o.title)).toEqual(["B", "A"]);
    // 钉死具体值——否则两边同为 undefined 时此断言恒真（功能缺席也能绿）
    expect(paletteOf(before, "A")).toBe(0);
    expect(paletteOf(after, "A")).toBe(0);
    expect(paletteOf(before, "B")).toBe(1);
    expect(paletteOf(after, "B")).toBe(1);
  });

  it("位次算在**存活腿**上——被守卫跳过的腿不占号，色板不留空洞", () => {
    const card = projectPredictionCard(
      eventWith([
        yesNoMarket("skip", null, "0.9"), // 无名 → 跳过，不占色板号
        yesNoMarket("a", "First", "0.30"),
        yesNoMarket("b", "Second", "0.50"),
      ]),
    );
    if (card?.kind !== "multi") throw new Error("expected multi");

    expect(card.outcomes.map((o) => o.title)).toEqual(["Second", "First"]);
    // 存活腿为 [First, Second] → 位次 0, 1（而非源数组的 1, 2）
    expect(card.outcomes.map((o) => o.paletteIndex)).toEqual([1, 0]);
  });
});

describe("projectPredictionCard — unsupported", () => {
  it("异构事件（含非-Yes/No 腿）→ unsupported → null（Phase-1 过滤）", () => {
    const heterogeneous = eventWith([
      yesNoMarket("a", "A", "0.4"),
      new PredictionMarket({
        id: "b",
        conditionId: "0xb",
        groupItemTitle: "Lakers",
        isResolved: false,
        tokens: [
          new OutcomeToken({ clobTokenId: "b-1", label: "Lakers", price: "0.5" }),
          new OutcomeToken({ clobTokenId: "b-2", label: "Celtics", price: "0.5" }),
        ],
      }),
    ]);
    expect(projectPredictionCard(heterogeneous)).toBeNull();
  });

  it("空 markets → unsupported → null", () => {
    expect(projectPredictionCard(eventWith([]))).toBeNull();
  });
});
