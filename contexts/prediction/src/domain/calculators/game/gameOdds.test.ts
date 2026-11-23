/**
 * 主线选取（PRD C1/C2）与按项目的档映射表（PRD B1）的单测。
 *
 * 🔴 **夹具是录制的真实上游形态**（gamma `/events/pagination?tag_slug=…`，2026-08-06 采）——
 * `competitive` / `volumeNum` / `liquidityNum` 的取值与**数组顺序**逐条照抄，`null` 也照抄
 * （上游真的会缺 `volumeNum`）。构造夹具复现不出「comp 最高的那条恰好不是数组第一条」这种组合。
 *
 * 🔴 **期望值写死成实测录到的 market id**，⛔ 不许拿被测函数自己算——那样是同义反复，规则改错也恒绿。
 */
import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionMarket } from "../../entities/PredictionMarket";
import {
  GAME_SPREAD_MARKET_TYPES,
  GAME_TOTAL_MARKET_TYPES,
  selectGameOddsMarket,
  selectMainLine,
} from "./gameOdds";

/** 本票的可渲染判据（让分 / 大小分格印的就是线值，没有线值这一格印不出东西）。 */
const hasLine = (market: PredictionMarket): boolean => market.line !== null;

/** 录制行 = `[id, line, competitive, volumeNum, liquidityNum]`（`null` = 上游真的没给这个键）。 */
type Recorded = readonly [string, number | null, number | null, number | null, number | null];

/** 一条候选（只带主线选取读的四项 + 两侧 token；两侧 label/价与选取无关）。 */
function candidate(sportsMarketType: string, row: Recorded): PredictionMarket {
  const [id, line, competitive, volumeNum, liquidityNum] = row;
  return new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    sportsMarketType,
    line,
    mainLineRank: { competitive, volume: volumeNum, liquidity: liquidityNum },
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-a`, label: "Over", price: "0.5" }),
      new OutcomeToken({ clobTokenId: `${id}-b`, label: "Under", price: "0.5" }),
    ],
    isResolved: false,
  });
}

function candidates(sportsMarketType: string, rows: readonly Recorded[]): PredictionMarket[] {
  return rows.map((row) => candidate(sportsMarketType, row));
}

/**
 * 实测录到的 `mlb-nym-cle-2026-08-06` 的 4 条 `spreads`（**数组序原样**）。
 *
 * 这一组同时钉住两件事：`competitive` 最高的是 `3366522`（也恰是数组第一条），而 `volumeNum` 最高的是
 * `3366537` ⇒ 「用没用 `competitive` 当主键」与「退化后走的是不是 `volumeNum`」各自都有可判的期望值。
 */
const NYM_CLE_SPREADS: readonly Recorded[] = [
  ["3366522", -1.5, 0.9821012055292297, 92.96, 70370.3755],
  ["3366535", -2.5, 0.9248768757659137, null, 13354.7352],
  ["3366536", -1.5, 0.9702850212249848, 175.060605, 53580.3169],
  ["3366537", -2.5, 0.9476651898884124, 533.736295, 70040.8318],
];

/**
 * 实测录到的 `mlb-laa-bal-2026-08-06` 的 3 条 `totals`（数组序原样）——`competitive` 最高的是
 * **数组第二条** `3366502`（line 9.5），数组首条是 `3366487`（line 10.5）。
 */
const LAA_BAL_TOTALS: readonly Recorded[] = [
  ["3366487", 10.5, 0.9957927755234136, 450.534215, 39399.0154],
  ["3366502", 9.5, 0.9999750006249843, 1327.452976, 59728.6821],
  ["3366503", 11.5, 0.9765386587241522, null, 17105.8602],
];

/** 实测录到的 `atp-brouwer-erel-2026-08-06`（第四条三个排序键全缺）。 */
const BROUWER_EREL_SET_HANDICAP: readonly Recorded[] = [
  ["3348221", -1.5, 0.8990986535997662, null, 4467.1648],
  ["3348222", -1.5, 0.9996001599360256, 11.424284, 8129.0776],
];
const BROUWER_EREL_MATCH_TOTALS: readonly Recorded[] = [
  ["3348220", 21.5, 0.9957927755234136, null, 3722.4254],
  ["3348225", 22.5, 0.9944064636420137, null, 113.772],
  ["3348228", 23.5, null, null, null],
];

/** 实测录到的 `cs2-sashi-ntr-2026-08-06`（电竞：`spreads` 0 条、SPREAD 列只能吃 `map_handicap`）。 */
const SASHI_NTR_MAP_HANDICAP: readonly Recorded[] = [
  ["3373223", -1.5, 0.8031967229573703, null, 3756.1443],
  ["3377436", -1.5, 0.9910557221079755, null, 27.5],
];
const SASHI_NTR_TOTALS: readonly Recorded[] = [
  ["3373222", 2.5, 0.9944064636420137, 73.970815, 72.4066],
];

describe("selectMainLine — `competitive` 降序 → `volumeNum` → `liquidityNum`（PRD C1）", () => {
  it("⛔ 不是数组序：实测组里 comp 最高的是数组第二条", () => {
    expect(selectMainLine(candidates("totals", LAA_BAL_TOTALS))?.id).toBe("3366502");
    // 反向钉住：数组首条确实是另一条（否则上面那条断言只是碰巧）
    expect(LAA_BAL_TOTALS[0]?.[0]).toBe("3366487");
  });

  it("`competitive` 是主键：选中的那条 `volumeNum` 只排第四（不是按量选的）", () => {
    const main = selectMainLine(candidates("spreads", NYM_CLE_SPREADS));

    expect(main?.id).toBe("3366522");
    expect(main?.mainLineRank?.volume.toString()).toBe("92.96");
  });

  it("🔴 `competitive` 缺失即退 `volumeNum` 降序——**不是**退数组序", () => {
    // 上游撤字段 / 陈年盘的形态：整组 `competitive` 全缺（不是「值为 0」，是键根本没有）
    const stripped = NYM_CLE_SPREADS.map(([id, line, , volumeNum, liquidityNum]): Recorded => [
      id,
      line,
      null,
      volumeNum,
      liquidityNum,
    ]);

    // 数组首条是 3366522（comp 主键下的赢家）；按 `volumeNum` 降序则是 3366537
    expect(selectMainLine(candidates("spreads", stripped))?.id).toBe("3366537");
  });

  it("🔴 承受 `competitive` 值本身跳变：跟着新值换线，不冻结在上一条（PRD C3）", () => {
    // 同一组的第二发快照——live 期间上游把 comp 重算了（官网自己 24 分钟换 13 次，我们不抑制）
    const jittered: readonly Recorded[] = [
      ["3366522", -1.5, 0.7411, 92.96, 70370.3755],
      ["3366535", -2.5, 0.9248768757659137, null, 13354.7352],
      ["3366536", -1.5, 0.9996, 175.060605, 53580.3169],
      ["3366537", -2.5, 0.9476651898884124, 533.736295, 70040.8318],
    ];

    expect(selectMainLine(candidates("spreads", NYM_CLE_SPREADS))?.id).toBe("3366522");
    expect(selectMainLine(candidates("spreads", jittered))?.id).toBe("3366536");
  });

  it("comp 与 vol 双双打平（已完赛形态）→ 靠 `liquidityNum` 破平局", () => {
    // findings/r3：完赛后同 event 全部候选的 `competitive` 取值完全相同，成交量也一起死在同一个数上
    const settled = NYM_CLE_SPREADS.map(([id, line, , , liquidityNum]): Recorded => [
      id,
      line,
      0.5,
      0,
      liquidityNum,
    ]);

    expect(selectMainLine(candidates("spreads", settled))?.id).toBe("3366522");
  });

  it("三键全平 → 回落数组序（排序稳定）；空候选集 → null", () => {
    const flat: readonly Recorded[] = [
      ["a", -1.5, 1, 1, 1],
      ["b", -2.5, 1, 1, 1],
      ["c", -3.5, 1, 1, 1],
    ];

    expect(selectMainLine(candidates("spreads", flat))?.id).toBe("a");
    expect(selectMainLine([])).toBeNull();
  });

  it("不改动入参数组（同一份 markets 要连跑三列）", () => {
    const list = candidates("spreads", NYM_CLE_SPREADS);
    selectMainLine(list);

    expect(list.map((m) => m.id)).toEqual(["3366522", "3366535", "3366536", "3366537"]);
  });
});

describe("selectGameOddsMarket — 按项目的档映射表（PRD B1）", () => {
  it("MLB：SPREAD 列吃 `spreads`、TOTAL 列吃 `totals`", () => {
    const markets = [
      ...candidates("spreads", NYM_CLE_SPREADS),
      ...candidates("totals", LAA_BAL_TOTALS),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("3366522");
    expect(selectGameOddsMarket(markets, GAME_TOTAL_MARKET_TYPES, hasLine)?.id).toBe("3366502");
  });

  it("网球：SPREAD 列吃 `tennis_set_handicap`、TOTAL 列吃 `tennis_match_totals`", () => {
    const markets = [
      ...candidates("tennis_set_handicap", BROUWER_EREL_SET_HANDICAP),
      ...candidates("tennis_match_totals", BROUWER_EREL_MATCH_TOTALS),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("3348222");
    expect(selectGameOddsMarket(markets, GAME_TOTAL_MARKET_TYPES, hasLine)?.id).toBe("3348220");
  });

  it("电竞：SPREAD 列吃 `map_handicap`（`spreads` 上游 0 条）、TOTAL 列仍吃 `totals`", () => {
    const markets = [
      ...candidates("map_handicap", SASHI_NTR_MAP_HANDICAP),
      ...candidates("totals", SASHI_NTR_TOTALS),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("3377436");
    expect(selectGameOddsMarket(markets, GAME_TOTAL_MARKET_TYPES, hasLine)?.id).toBe("3373222");
  });

  it("⛔ 白名单外的档一条都不选（`nrfi` / `baseball_team_first_five_spread` / `round_handicap_game_1`）", () => {
    // 三条都给上「排序键拉满」的取值：真按白名单裁就一条都选不出来，忘了裁就会被选中
    const loud: readonly Recorded[] = [["x", -1.5, 1, 9e9, 9e9]];
    const markets = [
      ...candidates("nrfi", loud),
      ...candidates("baseball_team_first_five_spread", loud),
      ...candidates("round_handicap_game_1", loud),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)).toBeNull();
    expect(selectGameOddsMarket(markets, GAME_TOTAL_MARKET_TYPES, hasLine)).toBeNull();
  });

  it("同列多档同时在场 → 按白名单序取**先命中的那一档**，不跨档混选", () => {
    // 假想形态（上游未实测到同 event 既有 `spreads` 又有 `map_handicap`）：混选会把两个项目的线值放进
    // 同一个候选组，而 `competitive` 在跨档之间不可比。
    const markets = [
      ...candidates("map_handicap", [["map", -1.5, 0.99, 1, 1]]),
      ...candidates("spreads", [["spread", -2.5, 0.1, 1, 1]]),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("spread");
  });

  it("🔴 comp 最高那条渲不出来（缺线值）→ 顺位取同档下一条，**不是整列塌成 `—`**", () => {
    const markets = candidates("spreads", [
      ["no-line", null, 0.999, 1, 1],
      ["renderable", -1.5, 0.5, 1, 1],
    ]);

    expect(selectMainLine(markets)?.id).toBe("no-line"); // 纯排序不看渲不渲得出来
    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("renderable");
  });

  it("整档候选全渲不出来 → 顺位换下一档（不是就此认定该列缺档）", () => {
    const markets = [
      ...candidates("spreads", [["no-line", null, 0.999, 1, 1]]),
      ...candidates("map_handicap", [["map", -1.5, 0.1, 1, 1]]),
    ];

    expect(selectGameOddsMarket(markets, GAME_SPREAD_MARKET_TYPES, hasLine)?.id).toBe("map");
  });
});
