import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { projectTrendingView } from "./trendingView";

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
      // 只测页面级分流，No 价随意（读端不依赖其为补数）
      new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
    ],
  });

interface EventVolumes {
  readonly volume?: string;
  readonly volume24hr?: string;
}

const eventWith = (
  id: string,
  markets: PredictionMarket[],
  volumes: EventVolumes = {},
  tags: string[] = [],
) =>
  new PredictionEvent({
    id,
    slug: id,
    title: id,
    imageUrl: null,
    endDateIso: null,
    volume: volumes.volume ?? 0,
    volume24hr: volumes.volume24hr ?? 0,
    liquidity: 0,
    negRisk: false,
    tags,
    markets,
  });

/** up-or-down 盘（单 market、Up/Down 两侧、带 up-or-down tag ⇒ marketType='up-or-down'）。 */
const upDownEvent = (id: string, volumes?: EventVolumes) =>
  eventWith(
    id,
    [
      new PredictionMarket({
        id: `${id}-m`,
        conditionId: `0x${id}`,
        groupItemTitle: null,
        isResolved: false,
        tokens: [
          new OutcomeToken({ clobTokenId: `${id}-up`, label: "Up", price: "0.5" }),
          new OutcomeToken({ clobTokenId: `${id}-down`, label: "Down", price: "0.5" }),
        ],
      }),
    ],
    volumes,
    ["up-or-down"],
  );

const binaryEvent = (id: string, volumes?: EventVolumes) =>
  eventWith(id, [yesNoMarket(`${id}-m`, null, "0.4")], volumes);
const multiEvent = (id: string, volumes?: EventVolumes) =>
  eventWith(id, [yesNoMarket(`${id}-a`, "A", "0.3"), yesNoMarket(`${id}-b`, "B", "0.6")], volumes);
/** 空 markets → kind = unsupported → 无可渲染卡。 */
const unsupportedEvent = (id: string, volumes?: EventVolumes) => eventWith(id, [], volumes);

describe("projectTrendingView — 页面级投影", () => {
  it("binary + multi 都可渲染，且保序（发现调用已按 24h 成交量降序）", () => {
    // 首个可渲染者归 headline（票 05），其余保序入网格。
    const view = projectTrendingView({
      featured: [],
      events: [binaryEvent("first"), multiEvent("second"), binaryEvent("third")],
    });

    expect(view.headline?.eventId).toBe("first");
    expect(view.cards.map((c) => c.eventId)).toEqual(["second", "third"]);
    expect(view.cards.map((c) => c.kind)).toEqual(["multi", "binary"]);
  });

  it("unsupported 过滤并计数——不静默截断", () => {
    const view = projectTrendingView({
      featured: [],
      events: [
        binaryEvent("keep"),
        unsupportedEvent("drop-1"),
        multiEvent("keep-2"),
        unsupportedEvent("drop-2"),
      ],
    });

    expect(view.headline?.eventId).toBe("keep");
    expect(view.cards.map((c) => c.eventId)).toEqual(["keep-2"]);
    expect(view.filteredCount).toBe(2);
  });

  it("全 unsupported → 卡片流空、计数等于事件数（页面据此渲空态）", () => {
    const view = projectTrendingView({
      featured: [],
      events: [unsupportedEvent("a"), unsupportedEvent("b")],
    });

    expect(view.cards).toHaveLength(0);
    expect(view.filteredCount).toBe(2);
  });

  it("空事件流 → 卡片流空、零计数（冷启动不炸）", () => {
    const view = projectTrendingView({ featured: [], events: [] });

    expect(view.cards).toHaveLength(0);
    expect(view.filteredCount).toBe(0);
  });
});

describe("projectTrendingView — headline 头条", () => {
  it("headline = 首个可渲染卡片（发现调用已按 24h 成交量降序 ⇒ 首个即最活跃）", () => {
    const view = projectTrendingView({
      featured: [],
      events: [binaryEvent("top"), multiEvent("second")],
    });

    expect(view.headline?.eventId).toBe("top");
  });

  it("headline **不在** cards 中重复——用户不会以为有两个一模一样的市场", () => {
    const view = projectTrendingView({
      featured: [],
      events: [binaryEvent("top"), multiEvent("b"), binaryEvent("c")],
    });

    expect(view.headline?.eventId).toBe("top");
    expect(view.cards.map((c) => c.eventId)).toEqual(["b", "c"]);
    expect(view.cards.map((c) => c.eventId)).not.toContain("top");
  });

  it("headline 跳过 up-or-down——updown 无 featured 变体，进网格 updown 卡而非头条", () => {
    // 首个（最活跃）是 updown 盘 → 跳过当头条，落网格；binary 当头条。
    const view = projectTrendingView({
      featured: [],
      events: [
        upDownEvent("spx-updown", { volume24hr: "999" }),
        binaryEvent("real", { volume24hr: "10" }),
      ],
    });
    expect(view.headline?.eventId).toBe("real");
    expect(view.cards.map((c) => c.eventId)).toEqual(["spx-updown"]);
    expect(view.cards.map((c) => c.kind)).toEqual(["updown"]);
    // updown 仍算「可渲染」——不进 filteredCount。
    expect(view.filteredCount).toBe(0);
    expect(view.summary.marketCount).toBe(2);
  });

  it("headline 跳过 unsupported——首个**可渲染**者当头条，不是首个事件", () => {
    const view = projectTrendingView({
      featured: [],
      events: [unsupportedEvent("drop"), binaryEvent("real")],
    });

    expect(view.headline?.eventId).toBe("real");
    expect(view.cards).toHaveLength(0);
  });

  it("仅一个可渲染事件 → headline 有、网格空（不重复渲成两处）", () => {
    const view = projectTrendingView({ featured: [], events: [binaryEvent("only")] });

    expect(view.headline?.eventId).toBe("only");
    expect(view.cards).toHaveLength(0);
  });

  it("零可渲染事件 → headline null（壳据此不渲横幅，页面不炸）", () => {
    expect(projectTrendingView({ featured: [], events: [] }).headline).toBeNull();
    expect(
      projectTrendingView({ featured: [], events: [unsupportedEvent("a")] }).headline,
    ).toBeNull();
  });
});

describe("projectTrendingView — 两层（精选层 + 成交量层，ADR-0087 D7）", () => {
  it("headline = **精选层**首个 binary/multi，即使成交量层第一条量大得多", () => {
    // 现实形态：精选层是官方人工手排（量中位仅 $68.5K），成交量层头部是百万级。
    const view = projectTrendingView({
      featured: [binaryEvent("editorial-pick", { volume24hr: "68500" })],
      events: [multiEvent("biggest-volume", { volume24hr: "1340700" })],
    });

    expect(view.headline?.eventId).toBe("editorial-pick");
  });

  it("精选层首条是 updown/game ⇒ **跳过它继续找**，不是放弃（横幅只有 binary/multi 两种正文变体）", () => {
    const view = projectTrendingView({
      featured: [upDownEvent("f-updown"), multiEvent("f-multi")],
      events: [binaryEvent("v1")],
    });

    expect(view.headline?.eventId).toBe("f-multi");
    // 被跳过的那条照常进网格（updown 有自己的网格卡）。
    expect(view.cards.map((c) => c.eventId)).toEqual(["f-updown", "v1"]);
  });

  it("🔴 精选层为**空数组** ⇒ 从成交量层挑（不是降级分支，是函数在空输入上的定义）", () => {
    // 空精选层是正常输入：BFF 的精选那发挂了、或整层被 `ended` 滤空。
    const view = projectTrendingView({
      featured: [],
      events: [binaryEvent("v1"), multiEvent("v2")],
    });

    expect(view.headline?.eventId).toBe("v1");
    expect(view.cards.map((c) => c.eventId)).toEqual(["v2"]);
  });

  it("精选层里一个可渲染 binary/multi 都没有 ⇒ 落到成交量层，精选那些仍进网格", () => {
    const view = projectTrendingView({
      featured: [upDownEvent("f-updown"), unsupportedEvent("f-drop")],
      events: [binaryEvent("v1")],
    });

    expect(view.headline?.eventId).toBe("v1");
    expect(view.cards.map((c) => c.eventId)).toEqual(["f-updown"]);
    expect(view.filteredCount).toBe(1);
  });

  it("两层都没有 binary/multi ⇒ headline 为 null（既有行为，本票不变）", () => {
    const view = projectTrendingView({
      featured: [upDownEvent("f-updown")],
      events: [unsupportedEvent("v-drop")],
    });

    expect(view.headline).toBeNull();
    expect(view.cards.map((c) => c.eventId)).toEqual(["f-updown"]);
  });

  it("网格顺序 = 精选层在前、成交量层在后（层内各自保序）", () => {
    const view = projectTrendingView({
      featured: [binaryEvent("f1"), multiEvent("f2"), upDownEvent("f3")],
      events: [binaryEvent("v1"), multiEvent("v2")],
    });

    // f1 上了横幅 ⇒ 不在网格里；其余按「精选层 → 成交量层」的层序排。
    expect(view.headline?.eventId).toBe("f1");
    expect(view.cards.map((c) => c.eventId)).toEqual(["f2", "f3", "v1", "v2"]);
  });

  it("headline 不在网格里重复出现（它在精选层里，网格是从**两层**剔的）", () => {
    const view = projectTrendingView({
      featured: [binaryEvent("f1")],
      events: [binaryEvent("v1")],
    });

    expect(view.headline?.eventId).toBe("f1");
    expect(view.cards.map((c) => c.eventId)).not.toContain("f1");
  });

  it("统计口径 = **两层合计**的可渲染卡片（含头条）⇒ 恒等于网格卡数 + 1", () => {
    const view = projectTrendingView({
      featured: [binaryEvent("f1", { volume: "100", volume24hr: "10" })],
      events: [
        multiEvent("v1", { volume: "200", volume24hr: "20" }),
        unsupportedEvent("v-drop", { volume: "999999", volume24hr: "88888" }),
      ],
    });

    expect(view.summary.totalVolume.toFixed(0)).toBe("300");
    expect(view.summary.volume24h.toFixed(0)).toBe("30");
    expect(view.summary.marketCount).toBe(2);
    expect(view.summary.marketCount).toBe(view.cards.length + 1);
  });
});

describe("projectTrendingView — summary 聚合统计", () => {
  it("三段同口径：算在**全部可渲染卡片**上——**含 headline**，故 = 网格数 + 1", () => {
    const view = projectTrendingView({
      featured: [],
      events: [
        binaryEvent("a", { volume: "1000000.5", volume24hr: "20000.25" }),
        multiEvent("b", { volume: "2000000.25", volume24hr: "30000.75" }),
      ],
    });

    // headline（a）的量也算进去——它也在这一页上，只是待在横幅里。
    expect(view.summary.totalVolume.toFixed(2)).toBe("3000000.75");
    expect(view.summary.volume24h.toFixed(2)).toBe("50001.00");
    // 口径绑「可渲染数」而非 `cards.length`：headline 已被剔出 cards，
    // 取 cards.length 会少算一张 = 用户可自证的谎报。
    expect(view.headline).not.toBeNull();
    expect(view.cards).toHaveLength(1);
    expect(view.summary.marketCount).toBe(2);
    expect(view.summary.marketCount).toBe(view.cards.length + 1);
  });

  it("unsupported 不计入——否则 marketCount 大于眼前卡片数，成用户可自证的谎报", () => {
    const view = projectTrendingView({
      featured: [],
      events: [
        binaryEvent("keep", { volume: "100", volume24hr: "10" }),
        unsupportedEvent("drop", { volume: "999999", volume24hr: "88888" }),
      ],
    });

    expect(view.summary.totalVolume.toFixed(0)).toBe("100");
    expect(view.summary.volume24h.toFixed(0)).toBe("10");
    expect(view.summary.marketCount).toBe(1); // 仅 headline，网格空
  });

  // 注：壳在加载/失败态**不渲**副标题（零值 = 编造的「$0 traded · 0 markets」）；
  // 投影这层只保证「不炸、给零值」，渲不渲是壳的诚实性决策（见 PredictionPage.hasMarkets）。
  it("空事件流 → 三段全零、不炸（冷启动）", () => {
    const view = projectTrendingView({ featured: [], events: [] });

    expect(view.summary.totalVolume.isZero()).toBe(true);
    expect(view.summary.volume24h.isZero()).toBe(true);
    expect(view.summary.marketCount).toBe(0);
  });

  it("全 unsupported → 三段全零（有事件但一张卡都渲不出）", () => {
    const view = projectTrendingView({
      featured: [],
      events: [
        unsupportedEvent("a", { volume: "500", volume24hr: "50" }),
        unsupportedEvent("b", { volume: "600", volume24hr: "60" }),
      ],
    });

    expect(view.summary.totalVolume.isZero()).toBe(true);
    expect(view.summary.volume24h.isZero()).toBe(true);
    expect(view.summary.marketCount).toBe(0);
  });

  it("全程 BigNumber 无 float 中转——大额累计成交额不丢精度", () => {
    // 两个 9 位数量级金额相加：float 会在末位漂移，BigNumber 精确。
    const view = projectTrendingView({
      featured: [],
      events: [
        binaryEvent("a", { volume: "4274556030.27", volume24hr: "0" }),
        multiEvent("b", { volume: "184649877.99", volume24hr: "0" }),
      ],
    });

    expect(view.summary.totalVolume.toFixed(2)).toBe("4459205908.26");
  });
});
