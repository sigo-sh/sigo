/**
 * 行式赛事面的分组与组内定序（PRD F1/F2/F3）。纯函数层——**分组维度随档变**、组内按开赛时刻升序、
 * 归不了组的落尾，这三条在这里钉死；「组头印几件」是渲染层（见 `GameRowSection.test.tsx`）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { type GamePredictionCardView } from "@sigla/prediction";
import { LIVE_FACET_SLUG } from "@sigla/prediction/shell";

import { formatGameGroupDate, groupGameRows, resolveGameRowGroupBy } from "./gameRowGroups";

/** 只喂分组/定序真正读的三个字段，其余取够用的占位（这一层不碰渲染）。 */
function row(
  eventId: string,
  leagueSlug: string | null,
  startTimeIso: string | null,
): GamePredictionCardView {
  const side = (title: string) => ({
    title,
    tokenId: `${eventId}-${title}`,
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
    logoUrl: null,
    accent: null,
    score: null,
    record: null,
  });
  return {
    kind: "game",
    eventId,
    slug: `slug-${eventId}`,
    title: `Event ${eventId}`,
    imageUrl: null,
    volume: new BigNumber(1000),
    endDateIso: "2099-01-01T00:00:00Z",
    live: false,
    ended: false,
    finished: false,
    startTimeIso,
    outcomes: [side("A"), side("B")],
    draw: null,
    spread: null,
    total: null,
    gameNumber: null,
    leagueSlug,
  };
}

const LEAGUE_ORDER = [LIVE_FACET_SLUG, "mlb", "nba", "tennis"];

describe("resolveGameRowGroupBy — 分组维度随档变（F1）", () => {
  it("`All`（无 facet）与 `Live` 档按联赛", () => {
    expect(resolveGameRowGroupBy(undefined)).toBe("league");
    expect(resolveGameRowGroupBy(LIVE_FACET_SLUG)).toBe("league");
  });

  it("联赛 / 项目档按日期（档本身已锁定联赛，再按联赛分恒 1 组）", () => {
    expect(resolveGameRowGroupBy("mlb")).toBe("date");
    expect(resolveGameRowGroupBy("counter-strike-2")).toBe("date");
  });
});

describe("groupGameRows — 按联赛分组", () => {
  it("组间按侧栏名册序（不是数据里的出现序），组内保留各自的行", () => {
    const groups = groupGameRows(
      [row("a", "tennis", null), row("b", "mlb", null), row("c", "nba", null)],
      "league",
      LEAGUE_ORDER,
    );

    expect(groups.map((g) => g.key)).toEqual(["mlb", "nba", "tennis"]);
    expect(groups.map((g) => g.cards.map((c) => c.eventId))).toEqual([["b"], ["c"], ["a"]]);
    // 联赛组不带日期标签（那一维这一档没有意义）
    expect(groups.map((g) => g.dateIso)).toEqual([null, null, null]);
  });

  it("不在册的联赛落最后，且相互之间保服务端（成交量）序", () => {
    const groups = groupGameRows(
      [row("a", "handball", null), row("b", "mlb", null), row("c", "kabaddi", null)],
      "league",
      LEAGUE_ORDER,
    );

    expect(groups.map((g) => g.key)).toEqual(["mlb", "handball", "kabaddi"]);
  });

  it("无联赛归属（投影给 null）→ 单独一组且恒最后", () => {
    const groups = groupGameRows([row("a", null, null), row("b", "mlb", null)], "league", [
      ...LEAGUE_ORDER,
    ]);

    expect(groups.map((g) => g.key)).toEqual(["mlb", ""]);
    expect(groups[1]?.leagueSlug).toBeNull();
  });

  it("空行流 → 零组（空组不存在，组从数据派生）", () => {
    expect(groupGameRows([], "league", LEAGUE_ORDER)).toEqual([]);
  });
});

describe("groupGameRows — 按日期分组", () => {
  /** 本地时区的同一天两场 + 次日一场（用带 offset 的 ISO 钉住「按本地日切」）。 */
  const local = (dateTime: string) => {
    // 夹具写成本机时区的墙上时刻 ⇒ 断言与 CI 时区无关
    const date = new Date(dateTime);
    return date.toISOString();
  };

  it("组间按日期升序，组内按开赛时刻升序", () => {
    const groups = groupGameRows(
      [
        row("late", "mlb", local("2026-08-08T20:00")),
        row("second", "mlb", local("2026-08-07T21:00")),
        row("first", "mlb", local("2026-08-07T13:00")),
      ],
      "date",
      LEAGUE_ORDER,
    );

    expect(groups).toHaveLength(2);
    expect(groups[0]?.cards.map((c) => c.eventId)).toEqual(["first", "second"]);
    expect(groups[1]?.cards.map((c) => c.eventId)).toEqual(["late"]);
    // 日期组的标签取组内首场 ⇒ 与分组键同源
    expect(groups[0]?.dateIso).toBe(local("2026-08-07T13:00"));
    // 日期组不带联赛 slug
    expect(groups[0]?.leagueSlug).toBeNull();
  });

  it("缺开赛时刻的行归到同一组且恒最后（不是丢掉、也不是混进某一天）", () => {
    const groups = groupGameRows(
      [row("nostart", "mlb", null), row("dated", "mlb", local("2026-08-07T13:00"))],
      "date",
      LEAGUE_ORDER,
    );

    expect(groups.map((g) => g.key.length > 0)).toEqual([true, false]);
    expect(groups[1]?.cards.map((c) => c.eventId)).toEqual(["nostart"]);
    expect(groups[1]?.dateIso).toBeNull();
  });

  it("同刻开赛 → 回落服务端序（成交量降序），不重排", () => {
    const at = local("2026-08-07T13:00");
    const groups = groupGameRows(
      [row("high", "mlb", at), row("mid", "mlb", at), row("low", "mlb", at)],
      "date",
      LEAGUE_ORDER,
    );

    expect(groups[0]?.cards.map((c) => c.eventId)).toEqual(["high", "mid", "low"]);
  });

  it("组内缺开赛时刻的行落尾（不是被当成 1970 顶到最前）", () => {
    const groups = groupGameRows(
      [row("nostart", "mlb", null), row("dated", "mlb", local("2026-08-07T13:00"))],
      "league",
      LEAGUE_ORDER,
    );

    expect(groups[0]?.cards.map((c) => c.eventId)).toEqual(["dated", "nostart"]);
  });
});

describe("formatGameGroupDate", () => {
  it("印星期 + 月日（组头那行）", () => {
    // 时刻随本机时区变 ⇒ 只钉「月份印出来了」，别写死某个固定串
    expect(formatGameGroupDate(new Date("2026-08-07T13:00").toISOString())).toContain("Aug");
  });

  it("无 / 非法 → null（组头退化成只印件数，不造假日期）", () => {
    expect(formatGameGroupDate(null)).toBeNull();
    expect(formatGameGroupDate("not-a-date")).toBeNull();
  });
});
