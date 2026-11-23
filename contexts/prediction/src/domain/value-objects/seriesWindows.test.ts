/**
 * seriesWindows —— **Window slug codec** 与切片规则的单测（PRD D7a/D7b/D8b/D8c/D6/B8）。
 *
 * ⚠️ **切片的基准是 Viewport origin，不是 Anchor instance**（ADR-0065 Addendum 10 A-10.3
 * supersedes 旧 D8c 的「锚恒居第 3 格」）：下面各 `sliceInstance*` 的第二参一律读作**原点**。
 * D8c 的另两半（pill 与 chip 不相交、全行单向 oldest→newest）**没有被推翻**，仍由本文件钉着。
 *
 * 🔴 **夹具一律是票 01 实测抓回来的真实 slug**（findings/02 §1/§2/§5），不自己编：编出来的 slug
 * 必然与自己的实现自洽，测不到「1H 后缀指起点、daily 指终点」「1H/daily 是 ET 日期串不是 epoch」
 * 「2026-03 中旬前不带年份」这三处形态差异——而它们正是 codec 唯一会错的地方。
 *
 * codec 失效的表现是**静默少格子**（gamma 返 0 条 ⇒ 那一格不渲染），线上不会红 ⇒ 本层 + live
 * 契约哨兵（`seriesWindowsContract.live.test.ts`）是仅有的两道闸。
 */
import { describe, expect, it } from "vitest";

import {
  liveInstanceSlug,
  liveInstanceTargetSlug,
  liveWindowSlug,
  parseWindowSlug,
  projectWindowOutcome,
  sliceInstanceChips,
  sliceInstanceMoreMenu,
  sliceInstancePastMenu,
  sliceInstancePills,
  windowSlugAt,
  windowSlugsAround,
  type WindowInstance,
} from "./seriesWindows";

/** 票 01 findings/02 §1 的真实样本（endDate 一并抄回，用来钉「后缀指哪一端」）。 */
const FIXTURES = {
  fiveMinute: { slug: "bnb-updown-5m-1785207900", cadence: "5M", endIso: "2026-07-28T03:10:00Z" },
  fifteen: { slug: "bnb-updown-15m-1785207600", cadence: "15M", endIso: "2026-07-28T03:15:00Z" },
  fourHour: { slug: "eth-updown-4h-1785196800", cadence: "4h", endIso: "2026-07-28T04:00:00Z" },
  hourly: {
    slug: "bitcoin-up-or-down-july-27-2026-11pm-et",
    cadence: "1H",
    endIso: "2026-07-28T04:00:00Z",
  },
  daily: {
    slug: "bitcoin-up-or-down-on-july-28-2026",
    cadence: "daily",
    endIso: "2026-07-28T16:00:00Z",
  },
  // 2026-03 中旬之前那一代文法：**不带年份**（findings/02 §2 ②）。
  hourlyLegacy: {
    slug: "bitcoin-up-or-down-january-9-6pm-et",
    cadence: "1H",
    endIso: "2026-01-10T00:00:00Z",
  },
  dailyLegacy: {
    slug: "bitcoin-up-or-down-on-january-10",
    cadence: "daily",
    endIso: "2026-01-10T17:00:00Z",
  },
} as const;

/** 解析 legacy（无年份）形态时用来定年代的参照时刻——取样本自己那个月。 */
const NOW_2026_01 = Date.parse("2026-01-10T12:00:00Z");
const NOW_2026_07 = Date.parse("2026-07-28T03:07:00Z");

describe("parseWindowSlug —— 三种形态 + 两种 legacy 变体", () => {
  it.each([
    ["epoch · 5M", FIXTURES.fiveMinute, "epoch"],
    ["epoch · 15M", FIXTURES.fifteen, "epoch"],
    ["epoch · 4h", FIXTURES.fourHour, "epoch"],
    ["ET 日期+小时 · 1H", FIXTURES.hourly, "et-date-hour"],
    ["ET 日期 · daily", FIXTURES.daily, "et-date"],
  ])("%s → 形态识别 + 窗口终点与 gamma endDate 逐秒吻合", (_name, fixture, form) => {
    const anchor = parseWindowSlug(fixture.slug, fixture.cadence, NOW_2026_07);
    expect(anchor).not.toBeNull();
    expect(anchor!.form).toBe(form);
    // 🔴 三族同一口径：`endMs` 是窗口终点，无论后缀本身指的是起点还是终点。
    expect(anchor!.endMs).toBe(Date.parse(fixture.endIso));
  });

  it("legacy（无年份）两条同样解得开", () => {
    const hourly = parseWindowSlug(FIXTURES.hourlyLegacy.slug, "1H", NOW_2026_01);
    expect(hourly?.form).toBe("et-date-hour-legacy");
    expect(hourly?.endMs).toBe(Date.parse(FIXTURES.hourlyLegacy.endIso));

    const daily = parseWindowSlug(FIXTURES.dailyLegacy.slug, "daily", NOW_2026_01);
    expect(daily?.form).toBe("et-date-legacy");
    expect(daily?.endMs).toBe(Date.parse(FIXTURES.dailyLegacy.endIso));
  });

  it("🔴 legacy 的年代往**过去**推，不取「离 now 最近」——错年会把 endMs 推到未来、毒化缓存分档（B6）", () => {
    // 七月读一条一月的无年份 slug：「最近」是 2027-01（5 个月后），但那一年根本不存在这个文法。
    const daily = parseWindowSlug("bitcoin-up-or-down-on-january-10", "daily", NOW_2026_07)!;
    expect(daily.endMs).toBe(Date.parse("2026-01-10T17:00:00Z"));
    expect(daily.endMs).toBeLessThan(NOW_2026_07);

    const hourly = parseWindowSlug("bitcoin-up-or-down-january-9-6pm-et", "1H", NOW_2026_07)!;
    expect(hourly.endMs).toBe(Date.parse("2026-01-10T00:00:00Z"));

    // 跨年：一月初读十二月的 slug ⇒ 落到上一年，不是本年年底（那还没发生）。
    const december = parseWindowSlug(
      "bitcoin-up-or-down-on-december-30",
      "daily",
      Date.parse("2026-01-05T12:00:00Z"),
    )!;
    expect(december.endMs).toBe(Date.parse("2025-12-30T17:00:00Z"));
  });

  it("🔴 daily 的日期取窗口**终点**、1H 取**起点**小时（D7a 那张表最反直觉的一格）", () => {
    // 1H：`july-27-2026-11pm-et` = ET 7/27 23:00 起点 ⇒ 起点 03:00Z、终点 04:00Z。
    const hourly = parseWindowSlug(FIXTURES.hourly.slug, "1H", NOW_2026_07)!;
    expect(hourly.startMs).toBe(Date.parse("2026-07-28T03:00:00Z"));
    expect(hourly.endMs).toBe(Date.parse("2026-07-28T04:00:00Z"));

    // daily：`on-july-28-2026` = 终点 ET 7/28 12:00pm ⇒ 起点是**前一天**同刻。
    const daily = parseWindowSlug(FIXTURES.daily.slug, "daily", NOW_2026_07)!;
    expect(daily.endMs).toBe(Date.parse("2026-07-28T16:00:00Z"));
    expect(daily.startMs).toBe(Date.parse("2026-07-27T16:00:00Z"));
  });

  it("epoch 后缀是窗口**起点**（= endDate − cadence，findings 逐秒吻合）", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    expect(anchor.startMs).toBe(1_785_207_900_000);
    expect(anchor.endMs).toBe(anchor.startMs + 5 * 60_000);
  });

  it.each([
    ["无后缀", "btc-updown-5m", "5M"],
    ["后缀不是 epoch", "btc-updown-5m-tomorrow", "5M"],
    ["形状像但 cadence 对不上（5M 的 slug 报成 15M）", FIXTURES.fiveMinute.slug, "15M"],
    ["形状像但族对不上（daily 的 slug 报成 1H）", FIXTURES.daily.slug, "1H"],
    ["1H 的月份名不存在", "bitcoin-up-or-down-smarch-9-2026-6pm-et", "1H"],
    ["1H 的小时越界", "bitcoin-up-or-down-july-9-2026-19pm-et", "1H"],
    ["daily 的日期越界", "bitcoin-up-or-down-on-july-32-2026", "daily"],
    ["超长输入", `${"a".repeat(400)}-updown-5m-1785207900`, "5M"],
    ["cadence 没有窗口长度定义（weekly）", "btc-updown-weekly-1785207900", "weekly"],
    ["空串", "", "5M"],
  ])("解析失败：%s → null（喂 B4 的守卫，上游一次都不打）", (_name, slug, cadence) => {
    expect(parseWindowSlug(slug, cadence, NOW_2026_07)).toBeNull();
  });
});

describe("windowSlugAt —— 原地重建（round-trip）与兄弟窗编码", () => {
  it.each([
    ["5M", FIXTURES.fiveMinute],
    ["15M", FIXTURES.fifteen],
    ["4h", FIXTURES.fourHour],
    ["1H", FIXTURES.hourly],
    ["daily", FIXTURES.daily],
  ])("%s：解码后原地重建必须**逐字相等**", (_name, fixture) => {
    const anchor = parseWindowSlug(fixture.slug, fixture.cadence, NOW_2026_07)!;
    expect(windowSlugAt(anchor, 0)).toBe(fixture.slug);
  });

  it("legacy 两条同样 round-trip（重建出来的也不带年份）", () => {
    const hourly = parseWindowSlug(FIXTURES.hourlyLegacy.slug, "1H", NOW_2026_01)!;
    expect(windowSlugAt(hourly, 0)).toBe(FIXTURES.hourlyLegacy.slug);
    const daily = parseWindowSlug(FIXTURES.dailyLegacy.slug, "daily", NOW_2026_01)!;
    expect(windowSlugAt(daily, 0)).toBe(FIXTURES.dailyLegacy.slug);
  });

  it("epoch 族：兄弟 = 起点 ± k × cadence 秒", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    expect(windowSlugAt(anchor, -1)).toBe("bnb-updown-5m-1785207600");
    expect(windowSlugAt(anchor, 2)).toBe("bnb-updown-5m-1785208500");
  });

  it("1H · EDT（夏令时）：±1 小时按 ET 挂钟走，12 点制不补零", () => {
    const anchor = parseWindowSlug(FIXTURES.hourly.slug, "1H", NOW_2026_07)!;
    expect(windowSlugAt(anchor, -1)).toBe("bitcoin-up-or-down-july-27-2026-10pm-et");
    // 23:00 → 次日 00:00 ⇒ 日期进位且写作 `12am`（不是 `0am`）。
    expect(windowSlugAt(anchor, 1)).toBe("bitcoin-up-or-down-july-28-2026-12am-et");
  });

  it("1H · EST（冬令时）：同一条 codec 在 UTC−5 那半年照样重建", () => {
    // 🔴 时区必须是 America/New_York 含 DST，不是固定 UTC−4（findings/02 §2 ①）。
    const anchor = parseWindowSlug(FIXTURES.hourlyLegacy.slug, "1H", NOW_2026_01)!;
    expect(anchor.startMs).toBe(Date.parse("2026-01-09T23:00:00Z"));
    expect(windowSlugAt(anchor, 1)).toBe("bitcoin-up-or-down-january-9-7pm-et");
  });

  it("🔴 daily 跨 DST 切换日：按 ET 日历日 ± k 推，**不做 24h 乘法**（D4）", () => {
    // 2026-03-08 是美东进入 EDT 的那天 ⇒ 3/8 那个窗只有 23 小时。
    const anchor = parseWindowSlug("bitcoin-up-or-down-on-march-9-2026", "daily", NOW_2026_01)!;
    expect(windowSlugAt(anchor, -1)).toBe("bitcoin-up-or-down-on-march-8-2026");
    expect(windowSlugAt(anchor, -2)).toBe("bitcoin-up-or-down-on-march-7-2026");
    // 边界两侧的窗口终点都恒在 ET 12:00pm：冬 17:00Z、夏 16:00Z。
    expect(anchor.endMs).toBe(Date.parse("2026-03-09T16:00:00Z"));
    const before = parseWindowSlug("bitcoin-up-or-down-on-march-7-2026", "daily", NOW_2026_01)!;
    expect(before.endMs).toBe(Date.parse("2026-03-07T17:00:00Z"));
    // 那一天的窗口长度是 23h —— 若按 24h 乘法推，兄弟窗的日期会整体漂一天。
    expect(anchor.endMs - before.endMs).toBe(2 * 24 * 3_600_000 - 3_600_000);
  });

  it("daily 跨月/跨年按日历进位", () => {
    const anchor = parseWindowSlug("bitcoin-up-or-down-on-january-1-2026", "daily", NOW_2026_01)!;
    expect(windowSlugAt(anchor, -1)).toBe("bitcoin-up-or-down-on-december-31-2025");
  });

  it("windowSlugsAround：±range 全体（含锚本身），顺序 oldest→newest", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    const slugs = windowSlugsAround(anchor, 2);
    expect(slugs).toEqual([
      "bnb-updown-5m-1785207300",
      "bnb-updown-5m-1785207600",
      "bnb-updown-5m-1785207900",
      "bnb-updown-5m-1785208200",
      "bnb-updown-5m-1785208500",
    ]);
  });
});

describe("liveWindowSlug —— 当前时刻所在窗口（B8，零请求）", () => {
  it("epoch 族：floor(now / cadence) × cadence", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    const now = Date.parse("2026-07-28T05:03:20Z");
    expect(liveWindowSlug(anchor, now)).toBe(
      `bnb-updown-5m-${Date.parse("2026-07-28T05:00:00Z") / 1000}`,
    );
  });

  it("🔴 窗口边界秒：`now` 恰好等于某窗 endMs ⇒ 那个窗已结束，live 是**下一个**", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    const boundary = Date.parse("2026-07-28T05:05:00Z");
    expect(liveWindowSlug(anchor, boundary)).toBe(`bnb-updown-5m-${boundary / 1000}`);
  });

  it("1H：按 ET 挂钟小时", () => {
    const anchor = parseWindowSlug(FIXTURES.hourly.slug, "1H", NOW_2026_07)!;
    expect(liveWindowSlug(anchor, Date.parse("2026-07-28T05:30:00Z"))).toBe(
      "bitcoin-up-or-down-july-28-2026-1am-et",
    );
  });

  it("daily：窗口终点是**下一个** ET 12:00pm", () => {
    const anchor = parseWindowSlug(FIXTURES.daily.slug, "daily", NOW_2026_07)!;
    // ET 7/28 08:00am（= 12:00Z）仍在「终点 7/28 12:00pm」那个窗里。
    expect(liveWindowSlug(anchor, Date.parse("2026-07-28T12:00:00Z"))).toBe(
      "bitcoin-up-or-down-on-july-28-2026",
    );
    // 过了 ET 12:00pm（16:00Z）⇒ live 窗的终点变成 7/29。
    expect(liveWindowSlug(anchor, Date.parse("2026-07-28T16:00:00Z"))).toBe(
      "bitcoin-up-or-down-on-july-29-2026",
    );
  });
});

describe("liveInstanceTargetSlug —— `Go to live market` 出不出 + 去哪（B8 / D5）", () => {
  it("本页是过去窗 ⇒ 给出 live 窗的 slug（epoch 族）", () => {
    const now = Date.parse("2026-07-28T05:03:20Z");
    expect(liveInstanceTargetSlug(FIXTURES.fiveMinute.slug, "5M", now)).toBe(
      `bnb-updown-5m-${Date.parse("2026-07-28T05:00:00Z") / 1000}`,
    );
  });

  it("🔴 本页**就是** live 窗 ⇒ `null`（按钮不出现，页面也绝不自动导航）", () => {
    // 锚窗 = `[03:05, 03:10)`；取窗口内任一时刻 ⇒ 本页即 live 窗。
    const inside = Date.parse("2026-07-28T03:07:00Z");
    expect(liveInstanceTargetSlug(FIXTURES.fiveMinute.slug, "5M", inside)).toBeNull();
    // 恰好在本窗终点秒：那个窗已结束 ⇒ 按钮该出现，目标是下一个窗。
    const boundary = Date.parse("2026-07-28T03:10:00Z");
    expect(liveInstanceTargetSlug(FIXTURES.fiveMinute.slug, "5M", boundary)).toBe(
      `bnb-updown-5m-${boundary / 1000}`,
    );
  });

  it("本页是未来窗 ⇒ 同样给出 live 窗（「不是 live 窗」两个方向都算，US 17）", () => {
    const anchor = parseWindowSlug(FIXTURES.fiveMinute.slug, "5M", NOW_2026_07)!;
    const future = windowSlugAt(anchor, 3);
    const now = Date.parse("2026-07-28T03:07:00Z");
    expect(liveInstanceTargetSlug(future, "5M", now)).toBe(
      `bnb-updown-5m-${Date.parse("2026-07-28T03:05:00Z") / 1000}`,
    );
  });

  it("ET 日期串两族：形态从本页沿用（legacy 不凭空补上年份）", () => {
    const now = Date.parse("2026-07-28T16:30:00Z");
    expect(liveInstanceTargetSlug(FIXTURES.daily.slug, "daily", now)).toBe(
      "bitcoin-up-or-down-on-july-29-2026",
    );
    expect(liveInstanceTargetSlug(FIXTURES.hourly.slug, "1H", now)).toBe(
      "bitcoin-up-or-down-july-28-2026-12pm-et",
    );
    // legacy（无年份）深链进来 ⇒ 目标也是 legacy 文法（D7b：形态不特判、不猜）。
    expect(liveInstanceTargetSlug(FIXTURES.dailyLegacy.slug, "daily", now)).toBe(
      "bitcoin-up-or-down-on-july-29",
    );
  });

  it("slug 解不开 / cadence 不在射程内 ⇒ `null`（按钮安静地不出现）", () => {
    const now = NOW_2026_07;
    // 非 updown 形状的 slug（普通 binary 盘深链）。
    expect(liveInstanceTargetSlug("will-btc-hit-100k", "5M", now)).toBeNull();
    // cadence 段与声明的档不一致（那会算出一串存在但错位的窗）。
    expect(liveInstanceTargetSlug(FIXTURES.fiveMinute.slug, "15M", now)).toBeNull();
    // weekly+ 没有窗口长度定义 ⇒ 不在 Instance strip 射程内。
    expect(liveInstanceTargetSlug(FIXTURES.fiveMinute.slug, "weekly", now)).toBeNull();
  });
});

describe("projectWindowOutcome —— 胜负取链上结算结果（D6 双条件）", () => {
  it.each([
    ['["1", "0"]', "up"],
    ['["0", "1"]', "down"],
  ])("已结算 %s → %s", (outcomePrices, expected) => {
    expect(projectWindowOutcome({ closed: true, outcomes: '["Up", "Down"]', outcomePrices })).toBe(
      expected,
    );
  });

  it("🔴 已结束但**未结算**的窗：`closed:false` + 最后成交价 ⇒ null（不是「哪个数大谁赢」）", () => {
    // 票 01 实测样本 `bitcoin-up-or-down-july-27-2026-10pm-et`——这条若判成 down 就直接违反 US 8。
    expect(
      projectWindowOutcome({
        closed: false,
        outcomes: '["Up", "Down"]',
        outcomePrices: '["0.0005", "0.9995"]',
      }),
    ).toBeNull();
  });

  it.each([
    ["字段缺失", { closed: true, outcomes: null, outcomePrices: null }],
    ["非 JSON", { closed: true, outcomes: '["Up", "Down"]', outcomePrices: "not-json" }],
    ["三个值", { closed: true, outcomes: '["Up", "Down"]', outcomePrices: '["1", "0", "0"]' }],
    ["两个都是 1", { closed: true, outcomes: '["Up", "Down"]', outcomePrices: '["1", "1"]' }],
    [
      "已结算但价还没钉到 1/0",
      { closed: true, outcomes: '["Up", "Down"]', outcomePrices: '["0.97", "0.03"]' },
    ],
  ])("形状异常：%s → null（中性渲染，不瞎猜方向）", (_name, input) => {
    expect(projectWindowOutcome(input)).toBeNull();
  });

  it("`outcomes` 顺序反过来时按 Up 的真实下标读，不认死 index 0", () => {
    expect(
      projectWindowOutcome({
        closed: true,
        outcomes: '["Down", "Up"]',
        outcomePrices: '["0", "1"]',
      }),
    ).toBe("up");
  });
});

describe("sliceInstanceChips —— **Viewport origin** 恒居第 3 格（A-10.3），缺格不留空位（D8b）", () => {
  function instance(slug: string, endMs: number): WindowInstance {
    return { slug, endMs, outcome: null, closed: false };
  }
  /** 一串连续窗口：`w0`…`w6`，endMs 递增。 */
  const series = Array.from({ length: 7 }, (_, i) => instance(`w${i}`, 1_000 + i * 300_000));

  it("原点在中段：`-2 · -1 · 原点 · +1`，原点在第 3 格", () => {
    const chips = sliceInstanceChips(series, "w4");
    expect(chips.map((c) => c.slug)).toEqual(["w2", "w3", "w4", "w5"]);
    expect(chips[2]!.slug).toBe("w4");
  });

  it("原点在最新一格（没有未来窗）：只排到原点，不补幻影格", () => {
    const chips = sliceInstanceChips(series, "w6");
    expect(chips.map((c) => c.slug)).toEqual(["w4", "w5", "w6"]);
  });

  it("原点在最旧一格：前面没有就不占位，原点落在第 1 格", () => {
    const chips = sliceInstanceChips(series, "w0");
    expect(chips.map((c) => c.slug)).toEqual(["w0", "w1"]);
  });

  it("🔴 返回集有缺格（gamma 没返那几个窗）：排真实存在的，绝不渲一个点了落 not-found 的格子", () => {
    const sparse = [series[0]!, series[3]!, series[4]!, series[6]!];
    expect(sliceInstanceChips(sparse, "w4").map((c) => c.slug)).toEqual(["w0", "w3", "w4", "w6"]);
  });

  it("乱序输入按 endMs 归位（不信上游顺序）", () => {
    const shuffled = [series[3]!, series[1]!, series[4]!, series[2]!];
    expect(sliceInstanceChips(shuffled, "w3").map((c) => c.slug)).toEqual(["w1", "w2", "w3", "w4"]);
  });

  it("原点根本不在返回集里 → 空（整行不渲染，导航控件与页面必须自洽）", () => {
    expect(sliceInstanceChips(series, "nope")).toEqual([]);
  });
});

describe("sliceInstancePills —— 胜负 pill 段 `-6..-3`，与 chip 段**不相交**（D8c 中未被 A-10.3 推翻的那一半：订正官网重叠 bug）", () => {
  const WINDOW_MS = 300_000;
  const BASE_END_MS = Date.parse("2026-07-28T00:05:00Z");
  function instance(index: number): WindowInstance {
    return {
      slug: `w${index}`,
      endMs: BASE_END_MS + index * WINDOW_MS,
      // 偶数窗判 Up、奇数判 Down；最后两个窗尚未结算（未来窗 / 刚结束还没 resolve）。
      outcome: index >= 18 ? null : index % 2 === 0 ? "up" : "down",
      closed: index < 18,
    };
  }
  /** 一串连续窗口 `w0`…`w19`，endMs 递增（5 分钟一盘）。 */
  const series = Array.from({ length: 20 }, (_, i) => instance(i));

  /** 两段合起来必须是一条**单向且无重复**的时间轴——本 describe 的核心断言。 */
  function expectSegmentsDisjoint(anchorSlug: string): void {
    const pills = sliceInstancePills(series, anchorSlug);
    const chips = sliceInstanceChips(series, anchorSlug);
    const pillSlugs = pills.map((p) => p.slug);
    const chipSlugs = chips.map((c) => c.slug);
    expect(pillSlugs.filter((slug) => chipSlugs.includes(slug))).toEqual([]);
    // 方向统一：pill 段整体严格早于 chip 段（官网那两段方向相反，我们不抄）。
    if (pills.length > 0 && chips.length > 0) {
      expect(pills[pills.length - 1]!.endMs).toBeLessThan(chips[0]!.endMs);
    }
    // 段内也是 oldest→newest。
    expect(pillSlugs).toEqual([...pills].sort((a, b) => a.endMs - b.endMs).map((p) => p.slug));
  }

  it("锚在很久以前（前后都有窗）：pill = `-6..-3`，chip = `-2..+1`，两段严丝合缝不重叠", () => {
    // 锚 w10 ⇒ pill 覆盖 w4..w7、chip 覆盖 w8..w11：官网会把 w7 同时渲成最后一个 pill 与第一个 chip。
    expect(sliceInstancePills(series, "w10").map((p) => p.slug)).toEqual(["w4", "w5", "w6", "w7"]);
    expect(sliceInstanceChips(series, "w10").map((c) => c.slug)).toEqual([
      "w8",
      "w9",
      "w10",
      "w11",
    ]);
    expectSegmentsDisjoint("w10");
  });

  it("锚在 live 窗（后面只剩已上架的未来窗）：pill 段照旧四格", () => {
    // `now` 落在 w18 窗内 ⇒ live = w18（`endMs > now` 中最早的那个），它就是锚。
    const nowMs = series[17]!.endMs + 1_000;
    expect(liveInstanceSlug(series, nowMs)).toBe("w18");
    expect(sliceInstancePills(series, "w18").map((p) => p.slug)).toEqual([
      "w12",
      "w13",
      "w14",
      "w15",
    ]);
    expectSegmentsDisjoint("w18");
  });

  it("锚在未来窗（锚之后一格都没有）：chip 段短一格，pill 段仍是四格且不相交", () => {
    expect(sliceInstancePills(series, "w19").map((p) => p.slug)).toEqual([
      "w13",
      "w14",
      "w15",
      "w16",
    ]);
    expect(sliceInstanceChips(series, "w19").map((c) => c.slug)).toEqual(["w17", "w18", "w19"]);
    expectSegmentsDisjoint("w19");
  });

  it("锚前不够 6 格：有几格排几格，**不补幻影格**（D8b）", () => {
    expect(sliceInstancePills(series, "w5").map((p) => p.slug)).toEqual(["w0", "w1", "w2"]);
    expect(sliceInstancePills(series, "w3").map((p) => p.slug)).toEqual(["w0"]);
    // 锚在第 3 格及更靠前 ⇒ pill 段整个消失（`-3` 都不存在）。
    expect(sliceInstancePills(series, "w2")).toEqual([]);
    expect(sliceInstancePills(series, "w0")).toEqual([]);
  });

  it("🔴 返回集有缺格：只排真实存在的，绝不渲一个点了落 not-found 的格子", () => {
    const sparse = [series[0]!, series[3]!, series[7]!, series[9]!, series[10]!];
    // 位置口径与 chip 段一致（都按返回集里的名次数），缺的窗根本不占位。
    expect(sliceInstancePills(sparse, "w10").map((p) => p.slug)).toEqual(["w0", "w3"]);
    expect(sliceInstanceChips(sparse, "w10").map((c) => c.slug)).toEqual(["w7", "w9", "w10"]);
    expect(sliceInstancePills(sparse, "w10").map((p) => p.slug)).not.toContain("w7");
  });

  it("乱序输入按 endMs 归位（不信上游顺序）", () => {
    const shuffled = [...series].reverse();
    expect(sliceInstancePills(shuffled, "w10").map((p) => p.slug)).toEqual([
      "w4",
      "w5",
      "w6",
      "w7",
    ]);
  });

  it("🔴 锚深在未来时 pill 段会落到尚未结算的窗上：渲中性、**不掉格**（切片是位置口径，D8c）", () => {
    // 用户从 live 窗一路点 `+1` 走远 ⇒ 锚前第 6~3 格本身还没结算。此时**不抽掉那几格**：
    // 整行仍是一条连续时间轴，未结算就按 US 8 显中性——抽格会让行长随锚位置抖动且格位失去含义。
    const stillOpen = series.map((w, i) =>
      i < 4 ? w : { ...w, outcome: null, closed: false },
    ) satisfies readonly WindowInstance[];
    const pills = sliceInstancePills(stillOpen, "w10");
    expect(pills.map((p) => p.slug)).toEqual(["w4", "w5", "w6", "w7"]);
    expect(pills.map((p) => p.outcome)).toEqual([null, null, null, null]);
  });

  it("胜负随 instance 原样带出（投影在 ACL 出口做，切片不复算）", () => {
    expect(sliceInstancePills(series, "w10").map((p) => p.outcome)).toEqual([
      "up",
      "down",
      "up",
      "down",
    ]);
  });

  it("锚根本不在返回集里 → 空", () => {
    expect(sliceInstancePills(series, "nope")).toEqual([]);
  });
});

describe("sliceInstancePastMenu / sliceInstanceMoreMenu —— 两个下拉吃掉行上放不下的（B10）", () => {
  const WINDOW_MS = 300_000;
  const BASE_END_MS = Date.parse("2026-07-28T00:05:00Z");
  function instance(index: number): WindowInstance {
    return {
      slug: `w${index}`,
      endMs: BASE_END_MS + index * WINDOW_MS,
      outcome: index % 2 === 0 ? "up" : "down",
      closed: true,
    };
  }
  /** 端点一发的最大形状：锚居中、前后各 12 个（`WINDOW_SIBLING_RANGE`）⇒ 25 格。 */
  const series = Array.from({ length: 25 }, (_, i) => instance(i));
  const ANCHOR = "w12";

  it("`Past▾` = pill 段之前的全部（端点深度 ±12 ⇒ 恰好 `-12..-7`），oldest→newest", () => {
    expect(sliceInstancePastMenu(series, ANCHOR).map((w) => w.slug)).toEqual([
      "w0",
      "w1",
      "w2",
      "w3",
      "w4",
      "w5",
    ]);
  });

  it("`More▾` = chip 段之后的全部（`+2..+12`），oldest→newest", () => {
    expect(sliceInstanceMoreMenu(series, ANCHOR).map((w) => w.slug)).toEqual([
      "w14",
      "w15",
      "w16",
      "w17",
      "w18",
      "w19",
      "w20",
      "w21",
      "w22",
      "w23",
      "w24",
    ]);
  });

  it("🔴 四段合起来 = 返回集本身：既不重复渲染一个窗，也没有一个窗**够不着**", () => {
    const segments = [
      ...sliceInstancePastMenu(series, ANCHOR),
      ...sliceInstancePills(series, ANCHOR),
      ...sliceInstanceChips(series, ANCHOR),
      ...sliceInstanceMoreMenu(series, ANCHOR),
    ].map((w) => w.slug);
    // 无重复（官网那个「最后一个 pill 与第一个 chip 指同一 event」的 bug 的一般化形式）。
    expect(new Set(segments).size).toBe(segments.length);
    // 无遗漏，且整条仍是单向 oldest→newest。
    expect(segments).toEqual(series.map((w) => w.slug));
  });

  it("`More▾` 为空（daily 档：`+1` 已被 chip 占用，之后一格都没上架）⇒ 调用方据此不渲染那个按钮", () => {
    const daily = series.slice(0, 14); // 锚 w12 之后只剩 w13（= `+1`）
    expect(sliceInstanceMoreMenu(daily, ANCHOR)).toEqual([]);
    // 4h 档形状：`+2..+6` 只有 5 条，也是正确行为不是缺陷（B10 那张表）。
    expect(sliceInstanceMoreMenu(series.slice(0, 19), ANCHOR).map((w) => w.slug)).toEqual([
      "w14",
      "w15",
      "w16",
      "w17",
      "w18",
    ]);
  });

  it("`Past▾` 为空（锚前不足 7 格，pill 段就把过去全吃完了）", () => {
    expect(sliceInstancePastMenu(series, "w6")).toEqual([]);
    expect(sliceInstancePastMenu(series, "w0")).toEqual([]);
  });

  it("返回集有缺格：位置口径与 pill/chip 一致，只排真实存在的（D8b）", () => {
    const sparse = [series[0]!, series[2]!, series[5]!, series[9]!, series[12]!, series[20]!];
    expect(sliceInstancePastMenu(sparse, ANCHOR)).toEqual([]);
    expect(sliceInstanceMoreMenu(sparse, ANCHOR).map((w) => w.slug)).toEqual([]);
    // 锚后有两格时，`+1` 归 chip、`+2` 起归 `More▾`。
    const withFuture = [...sparse, series[21]!];
    expect(sliceInstanceMoreMenu(withFuture, ANCHOR).map((w) => w.slug)).toEqual(["w21"]);
  });

  it("乱序输入按 endMs 归位（不信上游顺序）", () => {
    const shuffled = [...series].reverse();
    expect(sliceInstancePastMenu(shuffled, ANCHOR).map((w) => w.slug)).toEqual([
      "w0",
      "w1",
      "w2",
      "w3",
      "w4",
      "w5",
    ]);
  });

  it("锚根本不在返回集里 → 两段都空（整行连同下拉一起不渲染）", () => {
    expect(sliceInstancePastMenu(series, "nope")).toEqual([]);
    expect(sliceInstanceMoreMenu(series, "nope")).toEqual([]);
  });
});
