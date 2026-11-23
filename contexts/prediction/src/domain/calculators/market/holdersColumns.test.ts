/**
 * 四种详情视图**一次全覆盖**（PRD R-B3）：本域「列表面加了形态、详情面没跟」的 `Market not found`
 * 已复发四次，对称表那道 TS2741 是编译期闸，这里是运行期的对偶。
 */
import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { projectEventDetail, projectGameDetail, projectUpDownDetail } from "./eventDetail";
import { projectHoldersColumns } from "./holdersColumns";

const token = (clobTokenId: string, label: string, price = "0.5") =>
  new OutcomeToken({ clobTokenId, label, price });

const market = (
  id: string,
  tokens: readonly OutcomeToken[],
  extra: { groupItemTitle?: string | null; sportsMarketType?: string } = {},
) =>
  new PredictionMarket({
    id,
    conditionId: `0xcond-${id}`,
    groupItemTitle: extra.groupItemTitle ?? null,
    ...(extra.sportsMarketType ? { sportsMarketType: extra.sportsMarketType } : {}),
    tokens,
    isResolved: false,
  });

const eventWith = (markets: readonly PredictionMarket[], tags: readonly string[] = []) =>
  new PredictionEvent({
    id: "790212",
    slug: "an-event",
    title: "An event",
    imageUrl: null,
    endDateIso: null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    tags,
    markets,
  });

describe("projectHoldersColumns — binary", () => {
  it("锚 = 唯一那条腿，两列 = 该腿两侧（label / sideIndex 查 outcomeTokenIndex）", () => {
    const view = projectEventDetail(
      eventWith([market("m1", [token("yes", "Yes"), token("no", "No")])]),
    )!;

    expect(projectHoldersColumns(view, view.headline)).toEqual({
      conditionId: "0xcond-m1",
      columns: [
        { tokenId: "yes", label: "Yes", sideIndex: 0, isYesNo: true },
        { tokenId: "no", label: "No", sideIndex: 1, isYesNo: true },
      ],
    });
  });
});

describe("projectHoldersColumns — multi", () => {
  const view = projectEventDetail(
    eventWith([
      market("m1", [token("a-yes", "Yes", "0.7"), token("a-no", "No", "0.3")], {
        groupItemTitle: "Alice",
      }),
      market("m2", [token("b-yes", "Yes", "0.2"), token("b-no", "No", "0.8")], {
        groupItemTitle: "Bob",
      }),
    ]),
  )!;

  it("锚跟着选中腿走（换腿 ⇒ 换 conditionId + 换两侧 token）", () => {
    const bob = view.outcomes.find((row) => row.label === "Bob")!;

    expect(projectHoldersColumns(view, bob)).toEqual({
      conditionId: "0xcond-m2",
      columns: [
        { tokenId: "b-yes", label: "Yes", sideIndex: 0, isYesNo: true },
        { tokenId: "b-no", label: "No", sideIndex: 1, isYesNo: true },
      ],
    });
  });

  it("🔴 列头是**侧名**不是行名——label 查的是 outcomeTokenIndex，不是 `row.label`", () => {
    const { columns } = projectHoldersColumns(view, view.headline);

    // 行名是候选名 `Alice`；列名必须是两侧的 `Yes` / `No`。拿 `row.label` 顶替就会印出「Alice holders」两遍。
    expect(view.headline.label).toBe("Alice");
    expect(columns.map((column) => column.label)).toEqual(["Yes", "No"]);
  });

  it("`activeRow` 缺省回落 headline（= 票据默认选中的那条）", () => {
    expect(projectHoldersColumns(view, null)).toEqual(projectHoldersColumns(view, view.headline));
  });
});

describe("projectHoldersColumns — game", () => {
  it("两列 = 两支队伍，label 原样不译、tone 走 sideIndex", () => {
    const view = projectGameDetail(
      eventWith(
        [
          market("g1", [token("home", "Los Angeles Lakers"), token("away", "Boston Celtics")], {
            groupItemTitle: "Match Winner",
            sportsMarketType: "moneyline",
          }),
        ],
        ["games"],
      ),
    )!;

    expect(projectHoldersColumns(view, view.headline)).toEqual({
      conditionId: "0xcond-g1",
      columns: [
        { tokenId: "home", label: "Los Angeles Lakers", sideIndex: 0, isYesNo: false },
        { tokenId: "away", label: "Boston Celtics", sideIndex: 1, isYesNo: false },
      ],
    });
  });
});

describe("projectHoldersColumns — updown", () => {
  const view = projectUpDownDetail(
    eventWith([market("w1", [token("up", "Up"), token("down", "Down")])]),
  )!;

  it("单腿面恒该腿（本视图没有 DetailOutcomeRow，锚取 view 自己的 conditionId）", () => {
    expect(projectHoldersColumns(view, null)).toEqual({
      conditionId: "0xcond-w1",
      columns: [
        { tokenId: "up", label: "Up", sideIndex: 0, isYesNo: false },
        { tokenId: "down", label: "Down", sideIndex: 1, isYesNo: false },
      ],
    });
  });

  it("🔴 updown 分支忽略 `activeRow`——签名收它只是为了让 kind 这根轴留在表里", () => {
    const foreignRow = projectEventDetail(
      eventWith([market("other", [token("yes", "Yes"), token("no", "No")])]),
    )!.headline;

    expect(projectHoldersColumns(view, foreignRow)).toEqual(projectHoldersColumns(view, null));
  });
});
