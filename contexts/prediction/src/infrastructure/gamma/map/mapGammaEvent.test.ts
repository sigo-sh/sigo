import { describe, expect, it } from "vitest";

import type { GammaEventDto } from "./gammaDto";
import { mapGammaEvent } from "./mapGammaEvent";

// 实测 Gamma 真实响应片段（binary event，stringified-JSON 边界）。
const BINARY_DTO: GammaEventDto = {
  id: "30001",
  slug: "will-the-us-invade-iran-before-2027",
  title: "Will the U.S. invade Iran before 2027? ", // 尾随空格（真实数据 quirk）
  image: "https://polymarket-upload.s3/x.png",
  icon: "https://polymarket-upload.s3/x-icon.png",
  endDate: "2027-01-01T00:00:00Z",
  volume: 184649877.9964621, // 累计成交额；event 级实测为 number（无 string 版，见 gammaDto 注）
  volume24hr: 1344929.2792270002, // number（非 string）
  liquidity: 500000.5,
  negRisk: false,
  markets: [
    {
      id: "558001",
      conditionId: "0xabc",
      groupItemTitle: null,
      outcomes: '["Yes", "No"]',
      clobTokenIds: '["5511507842", "1910830010"]',
      outcomePrices: '["0.235", "0.765"]',
    },
  ],
};

describe("mapGammaEvent", () => {
  it("解析 stringified-JSON 三数组 + 索引对齐（label ↔ tokenId ↔ price）", () => {
    const ev = mapGammaEvent(BINARY_DTO)!;
    expect(ev).not.toBeNull();
    expect(ev.title).toBe("Will the U.S. invade Iran before 2027?"); // trim
    expect(ev.imageUrl).toBe("https://polymarket-upload.s3/x.png");
    expect(ev.kind).toBe("binary");
    const m = ev.binaryMarket!;
    expect(m.yesToken?.clobTokenId).toBe("5511507842");
    expect(m.yesToken?.price.toString()).toBe("0.235");
    expect(m.noToken?.clobTokenId).toBe("1910830010");
    expect(m.noToken?.price.toString()).toBe("0.765");
    expect(ev.volume24hr.toFixed(2)).toBe("1344929.28");
    expect(ev.volume.toFixed(2)).toBe("184649878.00"); // .9964… 进位
    expect(ev.metricsAvailable).toBe(true);
  });

  it("累计成交额缺省 → safeBN 兜底 0，并标记指标不可用", () => {
    const { volume: _volume, ...withoutVolume } = BINARY_DTO;
    expect(mapGammaEvent(withoutVolume)!.volume.isZero()).toBe(true);
    expect(mapGammaEvent(withoutVolume)!.metricsAvailable).toBe(false);
    expect(mapGammaEvent({ ...BINARY_DTO, volume: null })!.volume.isZero()).toBe(true);
  });

  it("累计成交额收 string 版（Gamma market 级是 string；event 级今为 number，两型都吃）", () => {
    expect(mapGammaEvent({ ...BINARY_DTO, volume: "4274556030.27" })!.volume.toFixed(2)).toBe(
      "4274556030.27",
    );
  });

  it("market 级 `closed` → `isResolved`；缺字段按未结算兜底", () => {
    const dto: GammaEventDto = {
      id: "1",
      slug: "wc",
      markets: [
        {
          id: "m1",
          conditionId: "0x1",
          groupItemTitle: "Spain",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t1", "t2"]',
          outcomePrices: '["0.58", "0.42"]',
          closed: false,
        },
        {
          // 已淘汰候选：实测 `active: true` 但 `closed: true`、Yes 价钉死 0 —— 判据是 closed 非 active。
          id: "m2",
          conditionId: "0x2",
          groupItemTitle: "England",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t3", "t4"]',
          outcomePrices: '["0", "1"]',
          closed: true,
        },
        {
          id: "m3",
          conditionId: "0x3",
          groupItemTitle: "Brazil",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t5", "t6"]',
          outcomePrices: '["0.01", "0.99"]',
          // closed 缺失
        },
      ],
    };
    const ev = mapGammaEvent(dto)!;
    expect(ev.markets.map((m) => [m.groupItemTitle, m.isResolved])).toEqual([
      ["Spain", false],
      ["England", true],
      ["Brazil", false],
    ]);
  });

  it("`active:false` 占位保留槽被丢弃（negRisk 预留 App A/Other 槽，官网不显）；缺省/true 保留", () => {
    // 实测：#1 Paid App 事件的 gamma markets = 7 真实(active:true) + 7 占位(active:false, price 0.5, vol 0)。
    // 官网只显 7 真实；ACL 须丢弃 active:false，否则详情/卡片/概率图都冒出 App A…Other 假档。
    const dto: GammaEventDto = {
      id: "1",
      slug: "top-paid-app",
      markets: [
        {
          id: "real",
          conditionId: "0x1",
          groupItemTitle: "Shadowrocket",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t1", "t2"]',
          outcomePrices: '["0.95", "0.05"]',
          active: true,
        },
        {
          id: "ph-a",
          conditionId: "0x2",
          groupItemTitle: "App A",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t3", "t4"]',
          outcomePrices: '["0.5", "0.5"]',
          active: false,
        },
        {
          id: "ph-other",
          conditionId: "0x3",
          groupItemTitle: "Other",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t5", "t6"]',
          outcomePrices: '["0.5", "0.5"]',
          active: false,
        },
        {
          // active 缺失 → 保守保留（漏画一条活跃线比误杀更保守，同 closed 兜底哲学）。
          id: "no-active",
          conditionId: "0x4",
          groupItemTitle: "AnkiMobile",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["t7", "t8"]',
          outcomePrices: '["0.03", "0.97"]',
        },
      ],
    };
    const ev = mapGammaEvent(dto)!;
    // App A / Other（active:false）丢弃；Shadowrocket（true）+ AnkiMobile（缺省）保留。
    expect(ev.markets.map((m) => m.groupItemTitle)).toEqual(["Shadowrocket", "AnkiMobile"]);
  });

  it("非-Yes/No 队 vs 队 market → event unsupported（体育异构，Phase-1 过滤）", () => {
    const dto: GammaEventDto = {
      id: "30002",
      slug: "world-cup-winner",
      title: "World Cup Winner",
      markets: [
        {
          id: "m",
          conditionId: "0x1",
          groupItemTitle: "Spain",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["1", "2"]',
          outcomePrices: '["0.58", "0.42"]',
        },
        {
          id: "m2",
          conditionId: "0x2",
          groupItemTitle: "Total",
          outcomes: '["Over", "Under"]',
          clobTokenIds: '["3", "4"]',
          outcomePrices: '["0.5", "0.5"]',
        },
      ],
    };
    expect(mapGammaEvent(dto)!.kind).toBe("unsupported");
  });

  it("malformed / null 的 stringified 字段 → 空数组守卫（该腿丢弃，不炸卡）", () => {
    const dto: GammaEventDto = {
      id: "30003",
      slug: "malformed",
      title: "Malformed",
      markets: [{ id: "bad", conditionId: "0x", outcomes: "not-json", clobTokenIds: null }],
    };
    const ev = mapGammaEvent(dto)!;
    expect(ev.markets).toHaveLength(0);
    expect(ev.kind).toBe("unsupported");
  });

  it("映射 tags[] 的 slug（crypto facet 源）；缺 slug / 非数组 → 空数组守卫", () => {
    const dto: GammaEventDto = {
      ...BINARY_DTO,
      tags: [
        { id: "1", slug: "crypto", label: "Crypto" },
        { id: "2", slug: "bitcoin", label: "Bitcoin" },
        { id: "3", slug: "1H", label: "1H" },
        { id: "4", slug: null }, // 缺 slug → 跳过
        { id: "5" }, // 无 slug 字段 → 跳过
      ],
    };
    expect(mapGammaEvent(dto)!.tags).toEqual(["crypto", "bitcoin", "1H"]);
    // 缺 tags → 空数组
    expect(mapGammaEvent(BINARY_DTO)!.tags).toEqual([]);
    // tags: null → 空数组
    expect(mapGammaEvent({ ...BINARY_DTO, tags: null })!.tags).toEqual([]);
  });

  it("映射 seriesSlug（滚动系列分组键）；缺省 → null", () => {
    expect(mapGammaEvent({ ...BINARY_DTO, seriesSlug: "btc-up-or-down-5m" })!.seriesSlug).toBe(
      "btc-up-or-down-5m",
    );
    expect(mapGammaEvent(BINARY_DTO)!.seriesSlug).toBeNull();
  });

  it("映射赛事 teams / score / period（原样，不解析）；缺省 → [] / null", () => {
    // 队伍字段取自两份实测样本（`dota2-bb4-og-2026-08-04` / `wta-svitoli-maneiro-2026-08-04`）——
    // 一队一形态：电竞队 `alias` 实测恒 null，网球才有（`"E. Svitolina"`）。上游每队 10~12 键，
    // 本 DTO 只声明消费的 4 个。
    const dto: GammaEventDto = {
      ...BINARY_DTO,
      score: "000-000|2-1|Bo3",
      period: "3/3",
      teams: [
        {
          name: "BetBoom Team",
          alias: null,
          logo: "https://polymarket-upload.s3/dota-2_betboom.png",
          color: "#e03e3e",
          // 两队取值不同：同值夹具会让「把 teams[0] 广播给两侧」恒绿。`"0-0"` 的「视同无」判据在
          // 投影，不在 ACL ⇒ 这里必须原样透传。
          record: "0-0",
        },
        {
          name: "Elina Svitolina",
          alias: "E. Svitolina",
          logo: "https://polymarket-upload.s3/country-flags/ukr.png",
          color: "#134F89",
          record: "12-5",
        },
      ],
    };
    const ev = mapGammaEvent(dto)!;
    // 顺序 = gamma 原序（不重排、不判 home/away，ADR-0078 D3）。
    expect(ev.teams).toEqual([
      {
        name: "BetBoom Team",
        alias: null,
        logo: "https://polymarket-upload.s3/dota-2_betboom.png",
        color: "#e03e3e",
        record: "0-0",
      },
      {
        name: "Elina Svitolina",
        alias: "E. Svitolina",
        logo: "https://polymarket-upload.s3/country-flags/ukr.png",
        color: "#134F89",
        record: "12-5",
      },
    ]);
    // 原样串：白名单解析在卡片投影（PRD D8），ACL 不碰。
    expect(ev.score).toBe("000-000|2-1|Bo3");
    expect(ev.period).toBe("3/3");

    // 非赛事盘（绝大多数）：三项缺省，行为逐字不变。
    const plain = mapGammaEvent(BINARY_DTO)!;
    expect(plain.teams).toEqual([]);
    expect(plain.score).toBeNull();
    expect(plain.period).toBeNull();
    expect(mapGammaEvent({ ...BINARY_DTO, teams: null })!.teams).toEqual([]);
    // 空串 = 没有（别把 "" 当成一种待解析的比分形态）。
    const blank = mapGammaEvent({ ...BINARY_DTO, score: "", period: "" })!;
    expect(blank.score).toBeNull();
    expect(blank.period).toBeNull();
  });

  it("teams 逐项独立降级：缺队标 / 队色 / 短名 / 战绩照出该队；**无名的条目**才跳过", () => {
    const ev = mapGammaEvent({
      ...BINARY_DTO,
      teams: [
        { name: "  Kiwoom DRX  ", alias: null, logo: "", color: null },
        { name: null, alias: "ghost", logo: "https://x/l.png", color: "#fff" },
        { alias: "no-name" },
      ],
    })!;
    // 缺四项仍出这一队（丢队 = 卡上少一侧，PRD D7 明令不许）；空串 logo 归一为 null。
    expect(ev.teams).toEqual([
      { name: "Kiwoom DRX", alias: null, logo: null, color: null, record: null },
    ]);
  });

  it("缺 id 或 slug（无法定位/寻址）→ null", () => {
    expect(mapGammaEvent({ id: "", slug: "x" } as GammaEventDto)).toBeNull();
    expect(mapGammaEvent({ id: "x", slug: "" } as GammaEventDto)).toBeNull();
  });

  it("price 缺项经 safeBN 兜底 0（label/tokenId 成对即建 token）", () => {
    const dto: GammaEventDto = {
      id: "30004",
      slug: "missing-price",
      title: "Missing price",
      markets: [
        {
          id: "m",
          conditionId: "0x",
          outcomes: '["Yes", "No"]',
          clobTokenIds: '["1", "2"]',
          outcomePrices: '["0.6"]', // 只 1 个价
        },
      ],
    };
    const m = mapGammaEvent(dto)!.markets[0]!;
    expect(m.yesToken?.price.toString()).toBe("0.6");
    expect(m.noToken?.price.toString()).toBe("0"); // 缺项兜底 0
  });

  // —— series[]（评论流归属的原料，ADR-0088 D2）——ACL 以前静默丢掉整个 series[]。
  it("series[0] 的数字 id 与系列计数上到 entity（`/comments` 只认数字 id）", () => {
    const ev = mapGammaEvent({
      ...BINARY_DTO,
      commentCount: 29,
      series: [{ id: "10158", commentCount: 2227 }],
    })!;

    expect(ev.seriesId).toBe("10158");
    expect(ev.seriesCommentCount).toBe(2227);
    expect(ev.commentCount).toBe(29);
  });

  it("🔴 `series[]` 长度 >1 取 [0] 不报错（「至多一个」是观测不是契约，R-A2）", () => {
    const ev = mapGammaEvent({
      ...BINARY_DTO,
      series: [
        { id: "10158", commentCount: 2227 },
        { id: "99999", commentCount: 1 },
      ],
    })!;

    expect(ev.seriesId).toBe("10158");
    expect(ev.seriesCommentCount).toBe(2227);
  });

  it("series 为空数组 / 缺失 / 缺 commentCount → seriesId null，计数不臆造", () => {
    expect(mapGammaEvent({ ...BINARY_DTO, series: [] })!.seriesId).toBeNull();
    // 缺失（今天所有历史构造点 + 浏览线格式都是这一档）。
    expect(mapGammaEvent(BINARY_DTO)!.seriesId).toBeNull();
    expect(mapGammaEvent(BINARY_DTO)!.seriesCommentCount).toBeNull();
    expect(mapGammaEvent(BINARY_DTO)!.commentCount).toBe(0);
    // 有 series 但上游没给计数 → 归属仍成立、计数 null（不回落到窗级那个数）。
    const noCount = mapGammaEvent({ ...BINARY_DTO, series: [{ id: "10158" }] })!;
    expect(noCount.seriesId).toBe("10158");
    expect(noCount.seriesCommentCount).toBeNull();
    // 空 id 挂不上任何流（端点只认数字 id）→ 当作没有系列，别造一个必被 400 的 ref。
    expect(
      mapGammaEvent({ ...BINARY_DTO, series: [{ id: "", commentCount: 9 }] })!.seriesId,
    ).toBeNull();
  });
});
