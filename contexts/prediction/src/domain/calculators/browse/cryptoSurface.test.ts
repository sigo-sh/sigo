import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { projectPredictionCards } from "../market/predictionCard";
import {
  combineCryptoFacetCounts,
  CRYPTO_FACET_ALL,
  projectCryptoSurface,
  selectLiveMarkets,
} from "./cryptoSurface";

/** 造一个带 tags + volume24hr 的 crypto event（markets 用极简 Yes/No 满足 binary kind）。 */
function ev(id: string, tags: string[], volume24hr: number): PredictionEvent {
  return new PredictionEvent({
    id,
    slug: `slug-${id}`,
    title: `Event ${id}`,
    imageUrl: null,
    endDateIso: null,
    volume: volume24hr,
    volume24hr,
    liquidity: 0,
    negRisk: false,
    tags,
    markets: [
      new PredictionMarket({
        id: `${id}-m`,
        conditionId: `${id}-c`,
        groupItemTitle: null,
        isResolved: false,
        tokens: [
          new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: "0.5" }),
          new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
        ],
      }),
    ],
  });
}

/** 造一个 up-or-down 事件（单 market，两侧 label = Up/Down）。 */
function updownEv(id: string, upPrice: string, tags: string[]): PredictionEvent {
  return new PredictionEvent({
    id,
    slug: `slug-${id}`,
    title: `${id} Up or Down`,
    imageUrl: null,
    endDateIso: "2027-01-01T00:00:00Z",
    volume: 10,
    volume24hr: 10,
    liquidity: 0,
    negRisk: false,
    tags: ["crypto", "up-or-down", ...tags],
    markets: [
      new PredictionMarket({
        id: `${id}-m`,
        conditionId: `${id}-c`,
        groupItemTitle: null,
        isResolved: false,
        tokens: [
          new OutcomeToken({ clobTokenId: `${id}-up`, label: "Up", price: upPrice }),
          new OutcomeToken({ clobTokenId: `${id}-down`, label: "Down", price: "0.4" }),
        ],
      }),
    ],
  });
}

/** 造带 endDate + seriesSlug 的事件（selectLiveMarkets 用；markets 空——本函数只看 endDate/cadence/series）。 */
function liveEv(opts: {
  id: string;
  tags: string[];
  endDateIso: string | null;
  seriesSlug?: string | null;
}): PredictionEvent {
  return new PredictionEvent({
    id: opts.id,
    slug: `slug-${opts.id}`,
    title: opts.id,
    imageUrl: null,
    endDateIso: opts.endDateIso,
    volume: 10,
    volume24hr: 10,
    liquidity: 0,
    negRisk: false,
    tags: opts.tags,
    seriesSlug: opts.seriesSlug ?? null,
    markets: [],
  });
}

describe("selectLiveMarkets — 剔僵尸 + 滚动系列 collapse（票 09）", () => {
  const NOW = new Date("2026-07-19T02:00:00Z");
  const rollingTags = (coin: string) => ["crypto", "up-or-down", coin, "5M"];

  it("剔已结束/僵尸窗口（endDate <= now），保留未来窗口", () => {
    const zombie = liveEv({
      id: "z",
      tags: ["crypto", "daily"],
      endDateIso: "2025-12-19T16:00:00Z",
    });
    const endedNow = liveEv({
      id: "n",
      tags: ["crypto", "daily"],
      endDateIso: "2026-07-19T02:00:00Z",
    });
    const future = liveEv({
      id: "f",
      tags: ["crypto", "daily"],
      endDateIso: "2026-07-19T02:05:00Z",
    });
    const live = selectLiveMarkets([zombie, endedNow, future], NOW);
    expect(live.map((e) => e.id)).toEqual(["f"]);
  });

  it("无 endDate 的事件保留（无法证伪已结束，保守）", () => {
    const noEnd = liveEv({ id: "x", tags: ["crypto", "bitcoin"], endDateIso: null });
    expect(selectLiveMarkets([noEnd], NOW).map((e) => e.id)).toEqual(["x"]);
  });

  it("滚动系列 collapse：同 seriesSlug 多未来窗口 → 只留最早 endDate 一条", () => {
    const s = "btc-up-or-down-5m";
    const w1 = liveEv({
      id: "w1",
      tags: rollingTags("bitcoin"),
      endDateIso: "2026-07-19T02:02:00Z",
      seriesSlug: s,
    });
    const w2 = liveEv({
      id: "w2",
      tags: rollingTags("bitcoin"),
      endDateIso: "2026-07-19T02:07:00Z",
      seriesSlug: s,
    });
    const w3 = liveEv({
      id: "w3",
      tags: rollingTags("bitcoin"),
      endDateIso: "2026-07-19T02:12:00Z",
      seriesSlug: s,
    });
    // 顺序打乱证明取的是最早 endDate 而非首个
    const live = selectLiveMarkets([w2, w3, w1], NOW);
    expect(live.map((e) => e.id)).toEqual(["w1"]);
  });

  it("7 个滚动系列各 2 未来窗口 → collapse 到 7（每系列当前 live 实例）", () => {
    const coins = ["bitcoin", "ethereum", "solana", "xrp", "dogecoin", "hyperliquid", "bnb"];
    const events = coins.flatMap((coin) => {
      const s = `${coin}-up-or-down-5m`;
      return [
        liveEv({
          id: `${coin}-cur`,
          tags: rollingTags(coin),
          endDateIso: "2026-07-19T02:03:00Z",
          seriesSlug: s,
        }),
        liveEv({
          id: `${coin}-next`,
          tags: rollingTags(coin),
          endDateIso: "2026-07-19T02:08:00Z",
          seriesSlug: s,
        }),
      ];
    });
    const live = selectLiveMarkets(events, NOW);
    expect(live).toHaveLength(7);
    expect(live.map((e) => e.id).sort()).toEqual(coins.map((c) => `${c}-cur`).sort());
  });

  it("HYPE 无 curated coin tag 也按 seriesSlug collapse（不靠 coin getter）", () => {
    const s = "hype-up-or-down-5m";
    const cur = liveEv({
      id: "hype-cur",
      tags: ["crypto", "up-or-down", "hyperliquid", "5M"],
      endDateIso: "2026-07-19T02:03:00Z",
      seriesSlug: s,
    });
    const next = liveEv({
      id: "hype-next",
      tags: ["crypto", "up-or-down", "hyperliquid", "5M"],
      endDateIso: "2026-07-19T02:08:00Z",
      seriesSlug: s,
    });
    expect(cur.coin).toBeNull(); // 坐实 coin getter 对 HYPE 失效
    const live = selectLiveMarkets([cur, next], NOW);
    expect(live.map((e) => e.id)).toEqual(["hype-cur"]);
  });

  it("粗 cadence（daily）不 collapse：多未来窗口全留", () => {
    const d1 = liveEv({
      id: "d1",
      tags: ["crypto", "daily"],
      endDateIso: "2026-07-19T04:00:00Z",
      seriesSlug: "btc-daily",
    });
    const d2 = liveEv({
      id: "d2",
      tags: ["crypto", "daily"],
      endDateIso: "2026-07-20T04:00:00Z",
      seriesSlug: "btc-daily",
    });
    const live = selectLiveMarkets([d1, d2], NOW);
    expect(live.map((e) => e.id).sort()).toEqual(["d1", "d2"]);
  });

  it("混合：滚动取当前 live + 粗 cadence 全留 + 僵尸剔除", () => {
    const s = "eth-up-or-down-1H";
    const rollCur = liveEv({
      id: "r-cur",
      tags: ["crypto", "up-or-down", "ethereum", "1H"],
      endDateIso: "2026-07-19T02:10:00Z",
      seriesSlug: s,
    });
    const rollNext = liveEv({
      id: "r-next",
      tags: ["crypto", "up-or-down", "ethereum", "1H"],
      endDateIso: "2026-07-19T03:10:00Z",
      seriesSlug: s,
    });
    const coarse = liveEv({
      id: "coarse",
      tags: ["crypto", "weekly"],
      endDateIso: "2026-07-25T00:00:00Z",
    });
    const zombie = liveEv({
      id: "z",
      tags: ["crypto", "1H", "up-or-down", "solana"],
      endDateIso: "2025-12-01T00:00:00Z",
      seriesSlug: "sol-up-or-down-1H",
    });
    const live = selectLiveMarkets([rollCur, rollNext, coarse, zombie], NOW);
    expect(live.map((e) => e.id).sort()).toEqual(["coarse", "r-cur"].sort());
  });

  it("空输入 → 空（不崩）", () => {
    expect(selectLiveMarkets([], NOW)).toEqual([]);
  });
});

describe("projectPredictionCards — updown 变体（票 07）", () => {
  it("up-or-down 事件 → updown 卡（%Up = Up 价、Up/Down cents、cadence）", () => {
    const cards = projectPredictionCards([updownEv("btc", "0.6", ["bitcoin", "1H"])]);
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.kind).toBe("updown");
    if (card.kind !== "updown") throw new Error("expected updown");
    expect(card.upTokenId).toBe("btc-up");
    expect(card.upChance.toNumber()).toBeCloseTo(0.6);
    expect(card.upCents.toNumber()).toBeCloseTo(60);
    expect(card.downCents.toNumber()).toBeCloseTo(40);
    expect(card.cadence).toBe("1H");
    expect(card.ticker).toBe("BTC"); // 拼简洁标题零件（票 16）
  });

  it("ticker 派生：bitcoin→BTC、hyperliquid→HYPE（含非-curated coin）、无 coin tag→null", () => {
    const btc = projectPredictionCards([updownEv("btc", "0.5", ["bitcoin", "5M"])])[0]!;
    const hype = projectPredictionCards([updownEv("hype", "0.5", ["hyperliquid", "5M"])])[0]!;
    const noCoin = projectPredictionCards([updownEv("x", "0.5", ["5M"])])[0]!;
    expect(btc.kind === "updown" && btc.ticker).toBe("BTC");
    // HYPE 的 coin tag 不在 curated CRYPTO_COIN_SLUGS，但注册表含它。
    expect(hype.kind === "updown" && hype.ticker).toBe("HYPE");
    expect(noCoin.kind === "updown" && noCoin.ticker).toBeNull();
  });

  it("updown 事件不再被当 unsupported 过滤（Up/Down ≠ Yes/No 的坑）", () => {
    // 没有 updown 变体时，Up/Down 盘 isYesNo=false → unsupported → 被过滤成 0 卡。
    const cards = projectPredictionCards([updownEv("eth", "0.5", ["ethereum", "daily"])]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.kind).toBe("updown");
  });

  it("binary/multi 事件仍走常规投影（updown 只截 up-or-down tag）", () => {
    const binary = ev("b", ["crypto", "hit-price"], 100); // ev = Yes/No 单盘
    const cards = projectPredictionCards([binary]);
    expect(cards[0]!.kind).toBe("binary");
  });
});

describe("projectPredictionCards — 通用面也认 up-or-down（finance/politics… 面回归）", () => {
  // finance daily 的「S&P 500 Up or Down on July 20?」= 单 Up/Down 盘、无 coin/cadence tag。
  // 通用面壳（FacetBrowseSurface）用 projectPredictionCards——曾把这类事件当 unsupported 静默丢弃，
  // 致 finance/daily 侧栏计数 53 但只渲染 5 张卡（Bug）。
  it("finance 形态 up-or-down（无 coin/cadence tag）→ updown 卡，不再被丢", () => {
    const cards = projectPredictionCards([updownEv("spx", "0.44", [])]);
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.kind).toBe("updown");
    if (card.kind !== "updown") throw new Error("expected updown");
    expect(card.upCents.toNumber()).toBeCloseTo(44);
    expect(card.ticker).toBeNull(); // SPX 不在 curated coin 档
    expect(card.cadence).toBeNull(); // 无 cadence tag → 回退全标题、无倒计时
  });

  it("binary/multi 仍走常规投影（updown 只截 up-or-down tag）", () => {
    const binary = ev("b", ["finance", "stocks"], 100);
    expect(projectPredictionCards([binary])[0]!.kind).toBe("binary");
  });
});

describe("projectCryptoSurface — 计数", () => {
  const events = [
    ev("a", ["crypto", "bitcoin", "1H", "up-or-down"], 300),
    ev("b", ["crypto", "bitcoin", "daily", "up-or-down"], 200),
    ev("c", ["crypto", "ethereum", "daily", "multi-strikes"], 100),
    ev("d", ["crypto", "solana", "weekly", "hit-price"], 50),
  ];

  it("无 facet / 无 type：All = 全集，每档 = 带该 tag 的条数", () => {
    const { facets } = projectCryptoSurface(events, {});
    expect(facets[CRYPTO_FACET_ALL]).toBe(4);
    expect(facets["bitcoin"]).toBe(2);
    expect(facets["ethereum"]).toBe(1);
    expect(facets["daily"]).toBe(2);
    expect(facets["1H"]).toBe(1);
    expect(facets["weekly"]).toBe(1);
  });

  it("每个已知 facet slug 都有键（空档显 0，不消失）", () => {
    const { facets } = projectCryptoSurface(events, {});
    expect(facets["dogecoin"]).toBe(0);
    expect(facets["monthly"]).toBe(0);
    expect(facets["pre-market"]).toBe(0);
  });

  it("选 type 时侧栏 count 联动收窄（计数在 type 过滤集上做）", () => {
    const { facets } = projectCryptoSurface(events, { type: "up-or-down" });
    // up-or-down 只有 a、b（都 bitcoin）
    expect(facets[CRYPTO_FACET_ALL]).toBe(2);
    expect(facets["bitcoin"]).toBe(2);
    expect(facets["ethereum"]).toBe(0);
    expect(facets["daily"]).toBe(1); // 只有 b
    expect(facets["1H"]).toBe(1); // 只有 a
  });
});

describe("projectCryptoSurface — 过滤 + 排序", () => {
  const events = [
    ev("a", ["crypto", "bitcoin", "1H", "up-or-down"], 300),
    ev("b", ["crypto", "bitcoin", "daily", "up-or-down"], 200),
    ev("c", ["crypto", "ethereum", "daily", "multi-strikes"], 100),
    ev("d", ["crypto", "solana", "weekly", "hit-price"], 50),
  ];

  it("无过滤：全集按 volume24hr 降序", () => {
    const { matched, total } = projectCryptoSurface(events, {});
    expect(matched.map((e) => e.id)).toEqual(["a", "b", "c", "d"]);
    expect(total).toBe(4);
  });

  it("facet 单选：只留带该 facet tag 的事件", () => {
    const { matched, total } = projectCryptoSurface(events, { facet: "bitcoin" });
    expect(matched.map((e) => e.id)).toEqual(["a", "b"]);
    expect(total).toBe(2);
  });

  it("facet × type 交集", () => {
    const { matched } = projectCryptoSurface(events, { facet: "daily", type: "up-or-down" });
    // daily = b,c；up-or-down = a,b ⇒ 交集 = b
    expect(matched.map((e) => e.id)).toEqual(["b"]);
  });

  it('facet="all" 与省略等价（哨兵）', () => {
    const all = projectCryptoSurface(events, { facet: CRYPTO_FACET_ALL });
    const omitted = projectCryptoSurface(events, {});
    expect(all.matched.map((e) => e.id)).toEqual(omitted.matched.map((e) => e.id));
  });

  it("空档：facet 无任何匹配 → 空网格，但侧栏计数仍在", () => {
    const { matched, facets } = projectCryptoSurface(events, { facet: "dogecoin" });
    expect(matched).toEqual([]);
    expect(facets[CRYPTO_FACET_ALL]).toBe(4); // 侧栏常驻
  });

  it("空输入：All=0、全档 0、网格空（不崩）", () => {
    const { matched, total, facets } = projectCryptoSurface([], {
      facet: "bitcoin",
      type: "hit-price",
    });
    expect(matched).toEqual([]);
    expect(total).toBe(0);
    expect(facets[CRYPTO_FACET_ALL]).toBe(0);
    expect(facets["bitcoin"]).toBe(0);
  });
});

/**
 * 造一条滚动窗口盘：`tags` 只带 cadence（**不带 coin tag**，还原 HYPE 那种真实形态需按需加），
 * 资产靠 `seriesSlug` 认。`volume24hr` 刻意与 curated 序**不一致**——不然测试撞对了也不知道是谁的功劳。
 */
function rollingEv(opts: {
  seriesSlug: string;
  cadence: string;
  volume24hr: number;
  tags?: string[];
  slug?: string;
}): PredictionEvent {
  return new PredictionEvent({
    id: opts.seriesSlug,
    slug: opts.slug ?? `${opts.seriesSlug}-1784558400`,
    title: opts.seriesSlug,
    imageUrl: null,
    endDateIso: "2027-01-01T00:00:00Z",
    volume: opts.volume24hr,
    volume24hr: opts.volume24hr,
    liquidity: 0,
    negRisk: false,
    tags: ["crypto", opts.cadence, ...(opts.tags ?? [])],
    seriesSlug: opts.seriesSlug,
    markets: [],
  });
}

describe("projectCryptoSurface — rolling 面的 curated 资产序（ADR-0079）", () => {
  /** 7 条 5M 盘，**输入按 volume 降序**（= 脊柱缺省序），且该序与官方 curated 序不同。 */
  const fiveMin = [
    rollingEv({ seriesSlug: "eth-up-or-down-5m", cadence: "5M", volume24hr: 66.7 }),
    rollingEv({ seriesSlug: "btc-up-or-down-5m", cadence: "5M", volume24hr: 54.8 }),
    rollingEv({ seriesSlug: "xrp-up-or-down-5m", cadence: "5M", volume24hr: 2 }),
    rollingEv({ seriesSlug: "bnb-up-or-down-5m", cadence: "5M", volume24hr: 2 }),
    rollingEv({ seriesSlug: "sol-up-or-down-5m", cadence: "5M", volume24hr: 1.96 }),
    rollingEv({ seriesSlug: "doge-up-or-down-5m", cadence: "5M", volume24hr: 1.96 }),
    rollingEv({ seriesSlug: "hype-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
  ];

  it("5M 面逐位复现官方顺序（按 volume 排会让 ETH 第一 → 反证判据没退化成成交量）", () => {
    const { matched } = projectCryptoSurface(fiveMin, { facet: "5M" });
    expect(matched.map((e) => e.asset)).toEqual([
      "btc",
      "eth",
      "sol",
      "xrp",
      "doge",
      "hype",
      "bnb",
    ]);
  });

  it("顺序不随成交量抖动（滚动窗口的 volume24hr 每 5 分钟归零，是噪声键）", () => {
    // 把成交量整个洗一遍（含把 HYPE 顶成第一大），顺序必须纹丝不动。
    const shuffled = [
      rollingEv({ seriesSlug: "hype-up-or-down-5m", cadence: "5M", volume24hr: 9999 }),
      rollingEv({ seriesSlug: "bnb-up-or-down-5m", cadence: "5M", volume24hr: 888 }),
      rollingEv({ seriesSlug: "btc-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
      rollingEv({ seriesSlug: "eth-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
      rollingEv({ seriesSlug: "sol-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
      rollingEv({ seriesSlug: "xrp-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
      rollingEv({ seriesSlug: "doge-up-or-down-5m", cadence: "5M", volume24hr: 0 }),
    ];
    const { matched } = projectCryptoSurface(shuffled, { facet: "5M" });
    expect(matched.map((e) => e.asset)).toEqual([
      "btc",
      "eth",
      "sol",
      "xrp",
      "doge",
      "hype",
      "bnb",
    ]);
  });

  it("1H 档的**全名** seriesSlug 也排对（只列 ticker 别名的话 SOL 会静默沉底）", () => {
    const hourly = [
      rollingEv({ seriesSlug: "xrp-up-or-down-hourly", cadence: "1H", volume24hr: 100 }),
      rollingEv({ seriesSlug: "solana-up-or-down-hourly", cadence: "1H", volume24hr: 50 }),
      rollingEv({ seriesSlug: "btc-up-or-down-hourly", cadence: "1H", volume24hr: 10 }),
    ];
    const { matched } = projectCryptoSurface(hourly, { facet: "1H" });
    expect(matched.map((e) => e.asset)).toEqual(["btc", "sol", "xrp"]);
  });

  it("认不出的资产沉底，且彼此之间保住 volume 降序", () => {
    const withUnknown = [
      ...fiveMin.slice(0, 2),
      rollingEv({ seriesSlug: "aaa-up-or-down-5m", cadence: "5M", volume24hr: 5 }),
      rollingEv({ seriesSlug: "zzz-up-or-down-5m", cadence: "5M", volume24hr: 500 }),
    ];
    const { matched } = projectCryptoSurface(withUnknown, { facet: "5M" });
    expect(matched.map((e) => e.id)).toEqual([
      "btc-up-or-down-5m",
      "eth-up-or-down-5m",
      "zzz-up-or-down-5m", // 沉底两条之间：500 > 5
      "aaa-up-or-down-5m",
    ]);
  });

  it("非 rolling 档（daily）不换序——粗 cadence 无 collapse，成交量仍是真信号", () => {
    const daily = [
      rollingEv({ seriesSlug: "doge-up-or-down-daily", cadence: "daily", volume24hr: 900 }),
      rollingEv({ seriesSlug: "btc-up-or-down-daily", cadence: "daily", volume24hr: 100 }),
    ];
    const { matched } = projectCryptoSurface(daily, { facet: "daily" });
    expect(matched.map((e) => e.asset)).toEqual(["doge", "btc"]);
  });

  it("All 档（无 facet）不换序——官方也只在四个滚动档重排", () => {
    const { matched } = projectCryptoSurface(fiveMin);
    expect(matched.map((e) => e.asset)[0]).toBe("eth"); // volume 最大者
  });
});

describe("combineCryptoFacetCounts — 服务端公式的两项相加（ADR-0084 D2）", () => {
  /** 造一条滚动 live 窗口（带 cadence tag + seriesSlug）。 */
  function rolling(id: string, cadence: string, coin: string): PredictionEvent {
    return liveEv({
      id,
      tags: ["crypto", "up-or-down", coin, cadence],
      endDateIso: "2026-07-19T02:05:00Z",
      seriesSlug: `${coin}-up-or-down-${cadence}`,
    });
  }

  const server = { all: 373, "5M": 0, "1H": 0, daily: 22, bitcoin: 48, ethereum: 28 };

  it("右项 = 工作集里的滚动 live 窗口，按其携带的每个 facet tag 各加一次", () => {
    const counts = combineCryptoFacetCounts(server, [
      rolling("btc-5m", "5M", "bitcoin"),
      rolling("eth-5m", "5M", "ethereum"),
      rolling("btc-1h", "1H", "bitcoin"),
    ]);
    expect(counts["5M"]).toBe(2);
    expect(counts["1H"]).toBe(1);
    expect(counts["bitcoin"]).toBe(48 + 2);
    expect(counts["ethereum"]).toBe(28 + 1);
    // all = 左项 373（服务端已排掉滚动）+ 3 个滚动窗口
    expect(counts["all"]).toBe(376);
  });

  it("非滚动事件不计右项——它们已在服务端左项里（否则重复计数）", () => {
    const nonRolling = liveEv({
      id: "d1",
      tags: ["crypto", "daily", "bitcoin"],
      endDateIso: "2026-07-19T04:00:00Z",
    });
    const counts = combineCryptoFacetCounts(server, [nonRolling]);
    expect(counts["daily"]).toBe(22);
    expect(counts["bitcoin"]).toBe(48);
    expect(counts["all"]).toBe(373);
  });

  it("服务端没给的档从 0 起算（键位齐全，空档显 0 而非消失）", () => {
    const counts = combineCryptoFacetCounts({ all: 0 }, [rolling("sol-5m", "5M", "solana")]);
    expect(counts["5M"]).toBe(1);
    expect(counts["solana"]).toBe(1);
    expect(counts["dogecoin"]).toBe(0);
    expect(counts["pre-market"]).toBe(0);
  });
});
