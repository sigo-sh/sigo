import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { OutcomeBalance } from "../../domain/entities/OutcomeBalance";
import type { OutcomeBrowseMarket, OutcomeQuestion } from "../../domain/entities/OutcomeQuestion";
import {
  buildOutcomeClosePlans,
  filterOutcomePositions,
  outcomePositionMarketOptions,
  projectOutcomePositions,
  resolveOutcomePositionMarketFilter,
} from "./projectOutcomePositions";

const questions: ReadonlyArray<OutcomeQuestion> = [
  {
    identity: { kind: "question", questionId: 4 },
    questionId: 4,
    fallbackOutcomeId: 999,
    name: "Will BTC finish above the target?",
    category: "crypto",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: { kind: "unavailable", title: "Will BTC finish above the target?" },
    searchKeywords: [],
    openInterest: new BigNumber(0),
    firstYesCoin: "#1230",
    slots: [
      {
        outcomeId: 123,
        name: "BTC target",
        yesCoin: "#1230",
        yesChance: undefined,
        noChance: undefined,
        volume24h: new BigNumber(0),
        noVolume24h: new BigNumber(0),
        // 估值 mark（spotAssetCtx）与下单参考 mid（allMids）故意设不同值，
        // 断言两者不互相串用（SIGLA-1449）。
        yesMarkPx: "0.62",
        noMarkPx: "0.38",
        yesOrderMidPx: "0.63",
        noOrderMidPx: "0.37",
        quoteToken: "USDC",
        sides: [
          { binarySide: 0, side: "yes", token: 1230, label: "Yes" },
          { binarySide: 1, side: "no", token: 1231, label: "No" },
        ],
      },
    ],
  },
];

const standalone: OutcomeBrowseMarket = {
  identity: { kind: "standalone", outcomeId: 7177 },
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  category: "crypto",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: { kind: "unavailable", title: "BTC touches 77,500 by Nov 1 at 8:00 AM" },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#71770",
  slots: [
    {
      outcomeId: 7177,
      name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
      yesCoin: "#71770",
      yesChance: undefined,
      noChance: undefined,
      volume24h: new BigNumber(0),
      noVolume24h: new BigNumber(0),
      yesMarkPx: "0.12",
      noMarkPx: "0.88",
      yesOrderMidPx: "0.12",
      noOrderMidPx: "0.88",
      quoteToken: "USDC",
      sides: [
        { binarySide: 0, side: "yes", token: 71770, label: "Yes" },
        { binarySide: 1, side: "no", token: 71771, label: "No" },
      ],
      sideSlugs: [
        "btc-touches-77500-by-nov-1-at-800-am",
        "btc-touches-77500-by-nov-1-at-800-am-no",
      ],
    },
  ],
};

function balance(
  token: number,
  total: string,
  hold: string,
  entryNotional: string,
): OutcomeBalance {
  return new OutcomeBalance({ coin: `+${String(token)}`, token, total, hold, entryNotional });
}

describe("projectOutcomePositions", () => {
  it("按 token encoding 投影 Yes/No，并以 BigNumber 派生 entry、value、PnL 与 ROE", () => {
    const rows = projectOutcomePositions(
      [balance(1230, "20", "2", "8"), balance(1231, "30", "0", "18")],
      questions,
    );

    expect(rows.map((row) => row.side)).toEqual(["yes", "no"]);
    expect(rows[0]?.sideLabel).toBe("Yes");
    expect(rows[1]?.sideLabel).toBe("No");
    expect(rows[0]?.size.toString()).toBe("20");
    expect(rows[0]?.availableSize.toString()).toBe("18");
    expect(rows[0]?.entryPrice?.toString()).toBe("0.4");
    expect(rows[0]?.markPrice?.toString()).toBe("0.62");
    expect(rows[0]?.orderMid?.toString()).toBe("0.63");
    expect(rows[0]?.positionValue?.toString()).toBe("12.4");
    expect(rows[0]?.pnl?.toString()).toBe("4.4");
    expect(rows[0]?.roePercent?.toString()).toBe("55");
    // Close All 的市价单滑点基准读 orderMid（allMids），不跟随估值 markPrice（spotAssetCtx）。
    expect(buildOutcomeClosePlans(rows)).toMatchObject([
      { outcomeSide: "yes", size: "18", mid: "0.63" },
      { outcomeSide: "no", size: "30", mid: "0.37" },
    ]);
  });

  it("outcomeMeta 里找不到的腿（下架 / 已结算，非 fallback）直接丢弃，不渲染垃圾行（SIGLA-1448 story 14）", () => {
    const questionWithoutSides: OutcomeQuestion = {
      ...questions[0]!,
      slots: questions[0]!.slots.map(({ sides: _sides, ...slot }) => slot),
    };

    // sideSpecs 缺失（协议身份校验不过）与 outcomeId 整个不在当前 universe（下架）两类
    // 均应归一为「丢弃该行」，不再是官方实测前的「Unknown side」垃圾行。
    const sidesMissing = projectOutcomePositions(
      [balance(1230, "20", "0", "8")],
      [questionWithoutSides],
    );
    const outcomeUnlisted = projectOutcomePositions([balance(50000, "2", "0", "1")], questions);

    expect(sidesMissing).toEqual([]);
    expect(outcomeUnlisted).toEqual([]);
    expect(filterOutcomePositions(sidesMissing, { side: "yes", market: "all" })).toEqual([]);
    expect(buildOutcomeClosePlans(sidesMissing)).toEqual([]);
  });

  it("question 的 fallback 腿产出 Fallback-Yes/No 行：可点可平门关闭，但 size/available 仍是真实余额（SIGLA-1450）", () => {
    // 同时持有 fallback 的 Yes、No 两腿——两条行必须共享 marketKey/marketLabel（镜像其余非 fallback
    // 行的 market/side 两列分工），否则 Market 过滤器按 marketKey 去重时会互相覆盖（code review 发现）。
    const rows = projectOutcomePositions(
      [balance(9990, "2", "0.5", "1"), balance(9991, "3", "0", "0.6")],
      questions,
    );

    expect(rows).toHaveLength(2);
    const [yesRow, noRow] = rows;
    expect(yesRow?.side).toBe("yes");
    expect(yesRow?.sideLabel).toBe("Fallback-Yes");
    expect(noRow?.side).toBe("no");
    expect(noRow?.sideLabel).toBe("Fallback-No");
    // marketLabel 不带 side（与其余行一致），两腿同 marketKey——过滤器按市场合并成一项。
    expect(yesRow?.marketLabel).toBe("Fallback");
    expect(noRow?.marketLabel).toBe("Fallback");
    expect(yesRow?.marketKey).toBe(noRow?.marketKey);
    expect(outcomePositionMarketOptions(rows)).toEqual([
      { value: yesRow?.marketKey, label: "Fallback" },
    ]);
    // activeGroupKey 故意不同于 marketKey：fallback 腿仍属于所在 question，Active 过滤器按
    // 「同不同 question」比对，不能因为 marketKey 单独分组就把它排除在外（SIGLA-1452 code review）。
    expect(yesRow?.activeGroupKey).toBe("market:question:4");
    expect(
      filterOutcomePositions(rows, {
        side: "all",
        market: "active",
        activeMarketKey: "market:question:4",
      }),
    ).toHaveLength(2);
    expect(yesRow?.tradeSlug).toBeUndefined();
    expect(yesRow?.market).toBeNull();
    expect(yesRow?.size.toString()).toBe("2");
    expect(yesRow?.availableSize.toString()).toBe("1.5");
    expect(yesRow?.entryPrice).toBeNull();
    expect(yesRow?.markPrice).toBeNull();
    expect(yesRow?.positionValue).toBeNull();
    expect(yesRow?.pnl).toBeNull();
    expect(yesRow?.roePercent).toBeNull();
    expect(yesRow?.canClose).toBe(false);
    expect(yesRow?.closeIssue).toBeNull();
    expect(buildOutcomeClosePlans(rows)).toEqual([]);
  });

  it("standalone outcome 用一等市场自身名字命名，并带规范侧 slug 供 Market 单元格点击导航（SIGLA-1448）", () => {
    const rows = projectOutcomePositions([balance(71770, "2", "0", "0.2")], [standalone]);

    expect(rows[0]?.marketLabel).toBe("BTC touches 77,500 by Nov 1 at 8:00 AM");
    expect(rows[0]?.tradeSlug).toBe("btc-touches-77500-by-nov-1-at-800-am");
    expect(rows[0]?.side).toBe("yes");
    expect(rows[0]?.sideLabel).toBe("Yes");
  });

  it("低于既有 outcome min-notional 的可用持仓不生成 Close All plan", () => {
    // size 1 × orderMid 0.63 = 0.63 < OUTCOME_MIN_NOTIONAL(1)
    const rows = projectOutcomePositions([balance(1230, "1", "0", "0.4")], questions);

    expect(rows[0]?.canClose).toBe(false);
    expect(rows[0]?.closeIssue).toBe("belowMinNotional");
    expect(buildOutcomeClosePlans(rows)).toEqual([]);
  });

  it("行内 Market 平仓不可提交时给出可提示原因：可用为 0 / 缺下单参考价；可平行无原因（SIGLA-1447 补 1453 遗留）", () => {
    const questionWithoutMid: OutcomeQuestion = {
      ...questions[0]!,
      slots: questions[0]!.slots.map((slot) => ({
        ...slot,
        yesOrderMidPx: undefined,
        noOrderMidPx: undefined,
      })),
    };
    const [fullyHeld] = projectOutcomePositions([balance(1230, "20", "20", "8")], questions);
    const [noMid] = projectOutcomePositions([balance(1230, "20", "0", "8")], [questionWithoutMid]);
    const [closable] = projectOutcomePositions([balance(1230, "20", "0", "8")], questions);

    expect(fullyHeld?.canClose).toBe(false);
    expect(fullyHeld?.closeIssue).toBe("nothingAvailable");
    expect(noMid?.canClose).toBe(false);
    expect(noMid?.closeIssue).toBe("missingMid");
    expect(closable?.canClose).toBe(true);
    expect(closable?.closeIssue).toBeNull();
  });

  it("entryNtl=0 时 entryPrice 为 null，但 pnl/roe 官方口径强制归零（不是 null，避免除零/NaN，父票 story 10）", () => {
    const rows = projectOutcomePositions(
      [balance(1230, "3", "0", "0"), balance(1231, "0.05", "0", "0.01")],
      questions,
    );

    expect(rows[0]?.entryPrice).toBeNull();
    expect(rows[0]?.pnl?.toString()).toBe("0");
    expect(rows[0]?.roePercent?.toString()).toBe("0");
    expect(rows[1]?.canClose).toBe(false);
  });

  it("估值 mark 缺失时 positionValue/pnl/roe 显式降级为 null（区别于 entryNtl=0 的强制归零），但 orderMid 独立存在时 Close All 仍可用（估值与下单解耦，SIGLA-1449）", () => {
    const questionWithoutMark: OutcomeQuestion = {
      ...questions[0]!,
      slots: questions[0]!.slots.map((slot) => ({
        ...slot,
        yesMarkPx: undefined,
        noMarkPx: undefined,
      })),
    };
    const rows = projectOutcomePositions([balance(1230, "20", "2", "8")], [questionWithoutMark]);

    expect(rows[0]?.markPrice).toBeNull();
    expect(rows[0]?.positionValue).toBeNull();
    expect(rows[0]?.pnl).toBeNull();
    expect(rows[0]?.roePercent).toBeNull();
    expect(rows[0]?.orderMid?.toString()).toBe("0.63");
    expect(rows[0]?.canClose).toBe(true);
  });

  it("Side 与 Market 过滤可独立组合，选项与 rows 同源", () => {
    const rows = projectOutcomePositions(
      [balance(1230, "10", "0", "4"), balance(1231, "5", "0", "3")],
      questions,
    );
    const marketKey = rows[0]?.marketKey;
    if (marketKey === undefined) throw new Error("expected projected market key");

    expect(filterOutcomePositions(rows, { side: "no", market: marketKey })).toHaveLength(1);
    expect(outcomePositionMarketOptions(rows)).toEqual([
      { value: marketKey, label: "Will BTC finish above the target?" },
    ]);
  });

  it("question 按 questionId 合并其名下所有 slot：两个不同 slot 的持仓共享一个 Market 过滤项（SIGLA-1452 story 21）", () => {
    const multiSlotQuestion: OutcomeQuestion = {
      ...questions[0]!,
      slots: [
        questions[0]!.slots[0]!,
        {
          ...questions[0]!.slots[0]!,
          outcomeId: 456,
          name: "ETH target",
          yesCoin: "#4560",
          sides: [
            { binarySide: 0, side: "yes", token: 4560, label: "Yes" },
            { binarySide: 1, side: "no", token: 4561, label: "No" },
          ],
        },
      ],
    };
    const rows = projectOutcomePositions(
      [balance(1230, "10", "0", "4"), balance(4560, "5", "0", "3")],
      [multiSlotQuestion],
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]?.marketKey).toBe(rows[1]?.marketKey);
    expect(outcomePositionMarketOptions(rows)).toEqual([
      { value: rows[0]?.marketKey, label: "Will BTC finish above the target?" },
    ]);
  });

  it("Market 过滤器 Active 语义：命中当前交易页正在看的 outcome（同两侧），未命中或无活跃语境时不筛出任何行（SIGLA-1452 story 22）", () => {
    const rows = projectOutcomePositions(
      [balance(1230, "10", "0", "4"), balance(1231, "5", "0", "3")],
      questions,
    );
    const marketKey = rows[0]?.marketKey;
    if (marketKey === undefined) throw new Error("expected projected market key");

    // 当前交易页正看着同一 outcome：两侧都应命中（side=all）。
    expect(
      filterOutcomePositions(rows, { side: "all", market: "active", activeMarketKey: marketKey }),
    ).toHaveLength(2);
    // 当前交易页在看别的市场：不命中。
    expect(
      filterOutcomePositions(rows, {
        side: "all",
        market: "active",
        activeMarketKey: "market:outcome:7177",
      }),
    ).toHaveLength(0);
    // 非 outcome 交易页 / Portfolio 没有活跃市场语境：不回退成「不过滤」，直接空。
    expect(filterOutcomePositions(rows, { side: "all", market: "active" })).toHaveLength(0);
  });

  it("outcomePositionMarketOptions 按市场名字母序排列（SIGLA-1452 story 21）", () => {
    const rows = projectOutcomePositions(
      [balance(71770, "2", "0", "0.2"), balance(1230, "10", "0", "4")],
      [standalone, ...questions],
    );

    expect(outcomePositionMarketOptions(rows).map((option) => option.label)).toEqual([
      "BTC touches 77,500 by Nov 1 at 8:00 AM",
      "Will BTC finish above the target?",
    ]);
  });

  it("resolveOutcomePositionMarketFilter：Active 自愈成 All 只在「选了 Active 又没有活跃语境」，其余原样放行（SIGLA-1452 code review）", () => {
    expect(resolveOutcomePositionMarketFilter("active", undefined)).toBe("all");
    expect(resolveOutcomePositionMarketFilter("active", "market:outcome:7177")).toBe("active");
    expect(resolveOutcomePositionMarketFilter("all", undefined)).toBe("all");
    expect(resolveOutcomePositionMarketFilter("market:outcome:7177", undefined)).toBe(
      "market:outcome:7177",
    );
  });
});
