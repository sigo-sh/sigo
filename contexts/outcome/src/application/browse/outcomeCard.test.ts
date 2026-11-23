// outcomeCard 投影 + calculator 行为测试（grill-with-docs 2026-06-22，见 CONTEXT.md §Outcome 卡片投影）。
// 验外部行为：市场身份 → 卡片视图模型（question 结果行、standalone 逐侧概率、赔率与边界）。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type {
  OutcomeQuestion,
  OutcomeSlot,
  StandaloneOutcome,
} from "../../domain/entities/OutcomeQuestion";
import {
  outcomeCardMatchesQuery,
  projectOutcomeCard,
  projectOutcomeDetailCard,
  rankOutcomeCardsByVolume,
} from "./outcomeCard";

const bn = (v: number) => new BigNumber(v);

function slot(
  name: string,
  outcomeId: number,
  yesChance?: number,
  volume24h = "0",
  noVolume24h = "0",
  noChance?: string,
): OutcomeSlot {
  return {
    outcomeId,
    name,
    yesCoin: "#" + String(outcomeId * 10),
    yesChance: yesChance === undefined ? undefined : bn(yesChance),
    noChance: noChance === undefined ? undefined : new BigNumber(noChance),
    volume24h: new BigNumber(volume24h),
    noVolume24h: new BigNumber(noVolume24h),
    quoteToken: "USDC",
    sides: [
      { binarySide: 0, side: "yes", token: outcomeId * 10, label: "Yes" },
      { binarySide: 1, side: "no", token: outcomeId * 10 + 1, label: "No" },
    ],
    // slug 由 ACL 按官方算法生成（OutcomeInfoRepository.slug.test.ts）；卡片只透传。
    sideSlugs: [`slot-${outcomeId}-yes`, `slot-${outcomeId}-no`],
  };
}

function standalone(name: string, marketSlot: OutcomeSlot): StandaloneOutcome {
  return {
    identity: { kind: "standalone", outcomeId: marketSlot.outcomeId },
    outcomeId: marketSlot.outcomeId,
    name,
    category: "other",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: { kind: "unavailable", title: name },
    searchKeywords: [],
    slots: [marketSlot],
    openInterest: new BigNumber(0),
    firstYesCoin: marketSlot.yesCoin,
  };
}

function question(name: string, slots: OutcomeSlot[], questionId = 1): OutcomeQuestion {
  return {
    identity: { kind: "question", questionId },
    questionId,
    fallbackOutcomeId: questionId * 1000,
    name,
    category: "sports",
    subCategory: "football",
    icon: { kind: "category", category: "sports", subCategory: "football" },
    settlementDetails: { kind: "unavailable", title: name },
    searchKeywords: [],
    slots,
    openInterest: new BigNumber(0),
    firstYesCoin: slots[0]?.yesCoin,
  };
}

describe("projectOutcomeCard", () => {
  it("单结果 question 保留结果名、Outcomes (1) 计数与 Yes 侧导航", () => {
    const card = projectOutcomeCard(
      question("2026 World Series Winner", [slot("Los Angeles Dodgers", 17010, 0.315)], 1270),
    );

    expect(card?.isBinary).toBe(false);
    expect(card?.isYesNoBinary).toBe(false);
    expect(card?.outcomeCount).toBe(1);
    expect(card?.rows).toHaveLength(1);
    expect(card?.rows[0]).toMatchObject({
      label: "Los Angeles Dodgers",
      dir: "neutral",
      binarySide: 0,
      coin: "#170100",
      slug: "slot-17010-yes",
    });
    expect(card?.rows[0]?.chance?.toString()).toBe("0.315");
    expect(card?.rows[0]?.multiplier?.toFixed(2)).toBe("3.17");
  });

  it("question 与 standalone identity key 只取协议主键，不受展示或交易腿变化影响", () => {
    const questionMarket = question("Original title", [slot("Original slot", 11, 0.6)]);
    const changedQuestion = {
      ...questionMarket,
      name: "Changed title",
      slots: [slot("Changed slot", 12, 0.4)],
    };
    const standaloneMarket = standalone("Original standalone", slot("Original slot", 99, 0.6));
    const changedStandalone = {
      ...standaloneMarket,
      name: "Changed standalone",
      slots: [
        {
          ...slot("Changed slot", 99, 0.4),
          sides: [
            { binarySide: 1 as const, side: "no" as const, token: 991, label: "Changed No" },
            { binarySide: 0 as const, side: "yes" as const, token: 990, label: "Changed Yes" },
          ],
        },
      ],
    };

    expect(projectOutcomeCard(questionMarket)?.identityKey).toBe("question:1");
    expect(projectOutcomeCard(changedQuestion)?.identityKey).toBe("question:1");
    expect(projectOutcomeCard(standaloneMarket)?.identityKey).toBe("standalone:99");
    expect(projectOutcomeCard(changedStandalone)?.identityKey).toBe("standalone:99");
  });

  it("卡片投影市场级 venue 原值，无 venue 时保持 undefined", () => {
    const market = question("Sports question", [slot("Home", 1, 0.6), slot("Away", 2, 0.4)]);

    expect(projectOutcomeCard({ ...market, venue: "mkr" })?.venue).toBe("mkr");
    expect(projectOutcomeCard(market)?.venue).toBeUndefined();
    expect(
      projectOutcomeCard(standalone("Without venue", slot("Without venue", 3, 0.4))),
    ).not.toHaveProperty("venue");
  });

  it("recurring 市场带出结算时间与底层币，非 recurring 两字段缺省（SIGLA-1408）", () => {
    const market = question("Sports question", [slot("Home", 1, 0.6), slot("Away", 2, 0.4)]);
    const recurringMarket = {
      ...market,
      settlesAt: 1_700_000_000_000,
      recurring: { underlying: "BTC" },
    };

    const card = projectOutcomeCard(recurringMarket);
    expect(card?.settlesAt).toBe(1_700_000_000_000);
    expect(card?.recurring).toEqual({ underlying: "BTC" });

    const nonRecurringCard = projectOutcomeCard(market);
    expect(nonRecurringCard).not.toHaveProperty("settlesAt");
    expect(nonRecurringCard).not.toHaveProperty("recurring");
  });

  it("standalone 二元行保持 sideSpecs 的 label、side、coin 与独立 slug", () => {
    const baseSlot = slot("June Fed rate change", 10225, 0.25, "121.5");
    const market: StandaloneOutcome = {
      identity: { kind: "standalone", outcomeId: 10225 },
      outcomeId: 10225,
      name: "June Fed rate change",
      category: "economics",
      subCategory: undefined,
      icon: { kind: "category", category: "economics", subCategory: undefined },
      settlementDetails: { kind: "unavailable", title: "June Fed rate change" },
      searchKeywords: [],
      openInterest: new BigNumber(0),
      slots: [
        {
          ...baseSlot,
          sides: [
            { binarySide: 0, side: "yes", token: 102250, label: "Change" },
            { binarySide: 1, side: "no", token: 102251, label: "No Change" },
          ],
          sideSlugs: ["june-fed-rate-change-change", "june-fed-rate-change-no-change"],
        },
      ],
      firstYesCoin: "#102250",
    };

    const card = projectOutcomeCard(market);

    expect(card?.identity).toEqual({ kind: "standalone", outcomeId: 10225 });
    expect(card?.icon).toEqual({
      kind: "category",
      category: "economics",
      subCategory: undefined,
    });
    expect(
      card?.rows.map(({ label, binarySide, coin, slug }) => ({
        label,
        binarySide,
        coin,
        slug,
      })),
    ).toEqual([
      {
        label: "Change",
        binarySide: 0,
        coin: "#102250",
        slug: "june-fed-rate-change-change",
      },
      {
        label: "No Change",
        binarySide: 1,
        coin: "#102251",
        slug: "june-fed-rate-change-no-change",
      },
    ]);
  });

  it("ACL 建不出 slug 的 slot 不出行（官方同样无 URL 可进）", () => {
    const { sideSlugs: _omitted, ...withoutSlugs } = slot("Malformed recurring", 5, 0.5);

    expect(
      projectOutcomeCard(question("Q", [slot("Listed", 4, 0.6), withoutSlugs]))?.rows.map(
        (row) => row.label,
      ),
    ).toEqual(["Listed"]);
  });

  it("sideSpecs 顺序反转时仍按 binarySide 绑定 label 与 coin", () => {
    const baseSlot = slot("Reversed labels", 77, 0.6);
    const market: StandaloneOutcome = {
      identity: { kind: "standalone", outcomeId: 77 },
      outcomeId: 77,
      name: "Reversed labels",
      category: "other",
      subCategory: undefined,
      icon: undefined,
      settlementDetails: { kind: "unavailable", title: "Reversed labels" },
      searchKeywords: [],
      openInterest: new BigNumber(0),
      slots: [
        {
          ...baseSlot,
          sides: [
            { binarySide: 0, side: "yes", token: 770, label: "No" },
            { binarySide: 1, side: "no", token: 771, label: "Yes" },
          ],
        },
      ],
      firstYesCoin: "#770",
    };

    expect(
      projectOutcomeCard(market)?.rows.map((row) => [row.label, row.binarySide, row.coin]),
    ).toEqual([
      ["No", 0, "#770"],
      ["Yes", 1, "#771"],
    ]);
  });

  it("side metadata 缺失时不伪造可导航行", () => {
    const { sides: _sides, ...slotWithoutSides } = slot("event", 9, 0.5);
    const market = question("missing sides", [slotWithoutSides]);

    expect(projectOutcomeCard(market)?.rows).toEqual([]);
  });

  it("精确汇总 active named outcomes 的 Yes + No 两侧 24h quote volume", () => {
    const card = projectOutcomeCard(
      question("BTC price range", [
        slot("Below", 1, 0.5, "87.3167", "1.5"),
        slot("Between", 2, 0.5, "0", "0"),
        slot("Above", 3, 0.5, "77.9328", "2.25"),
      ]),
    );

    expect(card?.feedVolume24h?.toString()).toBe("165.2495");
    expect(card?.selectorVolume24h?.toString()).toBe("168.9995");
  });

  it("单 slot 的选择器保留两侧合计（官方实测 166.15 + 85.85 = 252）", () => {
    const card = projectOutcomeCard(
      question("Sports question", [slot("Yes", 1, 0.5, "166.15", "85.85")]),
    );

    expect(card?.selectorVolume24h?.toString()).toBe("252");
    expect(card?.feedVolume24h?.toString()).toBe("166.15");
  });

  it("standalone 明确发布 side 0 feed 量与双侧 selector 量，不保留含糊别名", () => {
    const card = projectOutcomeCard(standalone("Pair", slot("Pair", 21408, 0.5, "0.15", "2.85")));

    expect(card?.feedVolume24h?.toString()).toBe("0.15");
    expect(card?.selectorVolume24h?.toString()).toBe("3");
    expect(card).not.toHaveProperty("volume24h");
    expect(card).not.toHaveProperty("feedRankVolume24h");
  });

  it("side 0 无量、side 1 有量：feed 为 0，selector 保留 No 侧成交（卡片展示口径，SIGLA-2175）", () => {
    const card = projectOutcomeCard(standalone("Pair", slot("Pair", 21408, 0.5, "0", "42.5")));

    expect(card?.feedVolume24h?.toString()).toBe("0");
    expect(card?.selectorVolume24h?.toString()).toBe("42.5");
  });

  it("未平仓名义额从市场读模型原样透出（派生已在 ACL 边界完成）", () => {
    const market = question("Sports question", [slot("Yes", 1, 0.5)]);
    const card = projectOutcomeCard({ ...market, openInterest: new BigNumber("44789.12") });

    expect(card?.openInterest?.toString()).toBe("44789.12");
  });

  it("标准 Yes / No 两侧标记为 isYesNoBinary（列表显示单一 Yes 概率）", () => {
    const card = projectOutcomeCard(standalone("BTC above 64,500?", slot("BTC", 7003, 0.52)));

    expect(card?.isYesNoBinary).toBe(true);
  });

  it("具名对抗两侧（ATL vs MIA）不是 Yes/No 二元——官方对它显示 `--` + 行内分段", () => {
    const base = slot("ATL v MIA", 7004, 0.66);
    const card = projectOutcomeCard(
      standalone("NFL Preseason Week 3: Atlanta Falcons v Miami Dolphins", {
        ...base,
        sides: [
          { binarySide: 0, side: "yes", token: 70040, label: "ATL" },
          { binarySide: 1, side: "no", token: 70041, label: "MIA" },
        ],
      }),
    );

    expect(card?.isBinary).toBe(true);
    expect(card?.isYesNoBinary).toBe(false);
    expect(card?.rows.map((row) => row.label)).toEqual(["ATL", "MIA"]);
  });

  it("多 slot 一律不是 Yes/No 二元", () => {
    const card = projectOutcomeCard(
      question("World Cup champion", [slot("Brazil", 1, 0.72), slot("Spain", 2, 0.63)]),
    );

    expect(card?.isYesNoBinary).toBe(false);
  });

  it("standalone 二元 → Yes/No 两行各取自己的概率，dir up/down，赔率派生", () => {
    const card = projectOutcomeCard(
      standalone("BTC above 64,500?", slot("BTC above 64,500", 7003, 0.52, "0", "0", "0.6")),
    );
    expect(card).not.toBeNull();
    expect(card?.isBinary).toBe(true);
    expect(card?.outcomeCount).toBe(1);
    expect(card?.title).toBe("BTC above 64,500?");
    expect(card?.categoryKey).toBe("other");
    expect(card?.rows).toHaveLength(2);

    const [yes, no] = card!.rows;
    expect(yes).toMatchObject({ label: "Yes", dir: "up" });
    expect(yes?.slug).toBe("slot-7003-yes");
    expect(yes?.chance?.toString()).toBe("0.52");
    expect(no).toMatchObject({ label: "No", dir: "down" });
    expect(no?.slug).toBe("slot-7003-no");
    expect(no?.chance?.toString()).toBe("0.6");
    // 两侧概率不互补，赔率分别取 1/0.52、1/0.6。
    expect(yes?.multiplier?.toFixed(2)).toBe("1.92");
    expect(no?.multiplier?.toFixed(2)).toBe("1.67");
  });

  it("多 slot（互斥）→ 按 chance 降序列前 3 行，label=slot.name，dir neutral", () => {
    const card = projectOutcomeCard(
      question("BTC price range", [
        slot("Below 62,113", 1, 0.34),
        slot("62,113 – 64,648", 2, 0.4),
        slot("Above 64,648", 3, 0.26),
        slot("Missing mark", 4, undefined),
      ]),
    );
    expect(card?.isBinary).toBe(false);
    expect(card?.outcomeCount).toBe(4);
    expect(card?.rows.map((r) => r.label)).toEqual([
      "62,113 – 64,648",
      "Below 62,113",
      "Above 64,648",
    ]);
    expect(card?.rows.every((r) => r.dir === "neutral")).toBe(true);
    expect(card?.rows[0]?.chance?.toString()).toBe("0.4");
    expect(card?.rows[0]?.multiplier?.toFixed(2)).toBe("2.50");
  });

  it("详情页放开 rowLimit：全部结果进 rows，展示顺序与色板序号仍与浏览卡同口径", () => {
    const card = projectOutcomeDetailCard(
      question("BTC price range", [
        slot("Below 62,113", 1, 0.34),
        slot("62,113 – 64,648", 2, 0.4),
        slot("Above 64,648", 3, 0.26),
        slot("Missing mark", 4, undefined),
      ]),
    );

    expect(card?.rows.map((r) => r.label)).toEqual([
      "62,113 – 64,648",
      "Below 62,113",
      "Above 64,648",
      "Missing mark",
    ]);
    expect(card?.rows.map((r) => r.dot)).toEqual([
      { kind: "palette", index: 1 },
      { kind: "palette", index: 0 },
      { kind: "palette", index: 2 },
      { kind: "palette", index: 3 },
    ]);
    expect(card?.rows[3]?.chance).toBeUndefined();
  });

  it("结果数 ≤4 时行圆点按原始位置（positionInQuestion）选色板序号，不受展示排序影响", () => {
    const card = projectOutcomeCard(
      question("BTC price range", [
        slot("Below 62,113", 1, 0.34), // position 0
        slot("62,113 – 64,648", 2, 0.4), // position 1，概率最高 → 排第一行展示
        slot("Above 64,648", 3, 0.26), // position 2
        slot("Missing mark", 4, undefined), // position 3，不进展示前 3
      ]),
    );
    // 展示顺序按概率降序：62,113-64,648(pos1) / Below(pos0) / Above(pos2)。
    expect(card?.rows.map((r) => r.label)).toEqual([
      "62,113 – 64,648",
      "Below 62,113",
      "Above 64,648",
    ]);
    expect(card?.rows.map((r) => r.dot)).toEqual([
      { kind: "palette", index: 1 },
      { kind: "palette", index: 0 },
      { kind: "palette", index: 2 },
    ]);
  });

  it("结果数 >4 时行圆点按概率排名（rankByChance）选色板序号，排名越界给 none", () => {
    const card = projectOutcomeCard(
      question("six-way", [
        slot("A", 1, 0.5),
        slot("B", 2, 0.4),
        slot("C", 3, 0.3),
        slot("D", 4, 0.2),
        slot("E", 5, 0.1),
        slot("F", 6, 0.05),
      ]),
    );
    expect(card?.outcomeCount).toBe(6);
    // 只展示前 3（按概率降序：A rank0 / B rank1 / C rank2），色板序号跟 rank 走。
    expect(card?.rows.map((r) => r.label)).toEqual(["A", "B", "C"]);
    expect(card?.rows.map((r) => r.dot)).toEqual([
      { kind: "palette", index: 0 },
      { kind: "palette", index: 1 },
      { kind: "palette", index: 2 },
    ]);
  });

  it("standalone 二元行圆点固定按 binarySide 配色，不进色板序号", () => {
    const card = projectOutcomeCard(standalone("Yes/No", slot("evt", 9, 0.6)));
    expect(card?.rows.map((r) => r.dot)).toEqual([
      { kind: "side", binarySide: 0 },
      { kind: "side", binarySide: 1 },
    ]);
  });

  it("多 slot 不归一化：各行概率按实显示，可不和为 1", () => {
    const card = projectOutcomeCard(
      question("uneven", [
        slot("A", 1, 0.7),
        slot("B", 2, 0.7),
        slot("C", 3, 0.6),
        slot("D", 4, 0.6),
      ]),
    );
    // 头两档各 0.7，合计已超过 1——不归一
    expect(card?.rows.map((r) => r.chance?.toString())).toEqual(["0.7", "0.7", "0.6"]);
    expect(card?.rows.map((r) => r.label)).toEqual(["A", "B", "C"]);
  });

  it("两个 named outcomes 同样按概率降序（官方对全部 question 卡排名）", () => {
    const card = projectOutcomeCard(
      question("two named outcomes", [slot("Draw", 1, 0.16), slot("Uruguay", 2, 0.34)]),
    );

    expect(card?.rows.map((r) => r.label)).toEqual(["Uruguay", "Draw"]);
    expect(card?.outcomeCount).toBe(2);
  });

  it("yesChance 缺失 → chance / multiplier 均 undefined（不杜撰）", () => {
    const binary = projectOutcomeCard(standalone("no mark", slot("evt", 9, undefined)));
    expect(binary?.rows[0]?.chance).toBeUndefined();
    expect(binary?.rows[0]?.multiplier).toBeUndefined();
    // 两侧 mark 均缺失时，各自没有展示概率。
    expect(binary?.rows[1]?.chance).toBeUndefined();
    expect(binary?.rows[1]?.multiplier).toBeUndefined();
  });

  it("选择器概率摘要随卡片发布：多选项取前 2 + 剩余计数，二元只给 Yes", () => {
    const multi = projectOutcomeCard(
      question("NFC West", [slot("ARI", 1, 0.22), slot("SF", 2, 0.78), slot("SEA", 3, 0.05)]),
    );
    const binary = projectOutcomeCard(standalone("BTC above?", slot("Yes", 4, 0.13)));

    expect(multi?.chanceSummary).toEqual({
      kind: "ranked",
      top: [
        { label: "SF", chance: bn(0.78) },
        { label: "ARI", chance: bn(0.22) },
      ],
      remainingCount: 1,
    });
    expect(binary?.chanceSummary).toEqual({ kind: "yesNo", yesChance: bn(0.13) });
  });

  it("全部 slot 已结算（slots 为空）→ null，不进列表", () => {
    expect(projectOutcomeCard(question("settled", []))).toBeNull();
  });
});

describe("rankOutcomeCardsByVolume", () => {
  it("按 side 0 口径 24h 量降序，No 侧量不参与排序（官方 /outcomes 口径）", () => {
    const cards = [
      projectOutcomeCard(question("Zero", [slot("Yes", 1, 0.5, "0", "900")], 1))!,
      projectOutcomeCard(question("Twenty", [slot("Yes", 2, 0.5, "20")], 2))!,
      projectOutcomeCard(question("Five", [slot("Yes", 3, 0.5, "5")], 3))!,
    ];

    expect(rankOutcomeCardsByVolume(cards).map((card) => card.title)).toEqual([
      "Twenty",
      "Five",
      "Zero",
    ]);
  });

  it("多结果卡的排序量是各结果 side 0 量之和", () => {
    const multi = projectOutcomeCard(
      question("Multi", [slot("A", 11, 0.5, "6"), slot("B", 12, 0.5, "6")], 1),
    )!;
    const single = projectOutcomeCard(question("Single", [slot("Yes", 2, 0.5, "10")], 2))!;

    expect(multi.feedVolume24h?.toFixed()).toBe("12");
    expect(rankOutcomeCardsByVolume([single, multi]).map((card) => card.title)).toEqual([
      "Multi",
      "Single",
    ]);
  });

  it("量相同时 question 在前、standalone 在后，各自按 id 升序，与输入顺序无关", () => {
    const cards = [
      projectOutcomeCard(standalone("S 7", slot("Yes", 7, 0.5, "5")))!,
      projectOutcomeCard(question("Q 9", [slot("Yes", 90, 0.5, "5")], 9))!,
      projectOutcomeCard(standalone("S 3", slot("Yes", 3, 0.5, "5")))!,
      projectOutcomeCard(question("Q 2", [slot("Yes", 20, 0.5, "5")], 2))!,
    ];

    expect(rankOutcomeCardsByVolume(cards).map((card) => card.title)).toEqual([
      "Q 2",
      "Q 9",
      "S 3",
      "S 7",
    ]);
  });
});

describe("outcomeCardMatchesQuery", () => {
  const sportsSlot = (): OutcomeSlot => ({
    ...slot("Washington Commanders v Indianapolis Colts", 6208, 0.6),
    sides: [
      { binarySide: 0, side: "yes", token: 62080, label: "WAS" },
      { binarySide: 1, side: "no", token: 62081, label: "IND" },
    ],
  });

  it("匹配标题、metadata 取值、standalone 两侧名与结果名，不分大小写、忽略首尾空白", () => {
    const card = projectOutcomeCard({
      ...standalone("NFL: Washington v Indianapolis", sportsSlot()),
      searchKeywords: ["USA National Football League (NFL)", "Match"],
    })!;

    for (const query of ["washington", "  national football ", "ind", "Colts"]) {
      expect(outcomeCardMatchesQuery(card, query)).toBe(true);
    }
    expect(outcomeCardMatchesQuery(card, "")).toBe(true);
    expect(outcomeCardMatchesQuery(card, "premier")).toBe(false);
  });

  it("question 卡匹配各结果名，但不匹配 Yes / No 这类 side 名（官方只对 standalone 收两侧名）", () => {
    const card = projectOutcomeCard(
      question("English Premier League Winner", [slot("Arsenal", 1473, 0.3)]),
    )!;

    expect(outcomeCardMatchesQuery(card, "arsenal")).toBe(true);
    expect(outcomeCardMatchesQuery(card, "no")).toBe(false);
  });
});
