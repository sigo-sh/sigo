import type { Page } from "@playwright/test";

import { type GammaEventDto, type PredictionEvent, type SurfaceKey } from "@sigla/prediction";
import {
  isSurfaceKey,
  liveInstanceTargetSlug,
  mapGammaEvent,
  PREDICTION_HOT_TOPIC_CANDIDATES,
  PREDICTION_SURFACE_REGISTRY,
  projectCryptoSurface,
  projectHotTopics,
  projectSurface,
  projectWeatherSurface,
  projectWindowOutcome,
  selectLiveMarkets,
  shapeHotTopicDto,
} from "@sigla/prediction/shell";

import { installPolymarketAccountMock, type PolymarketAccountOverrides } from "./polymarketAccount";
import {
  installPolymarketChainMock,
  type PolymarketChainHandle,
  type PolymarketChainState,
} from "./polymarketChain";
import {
  installPolymarketClobWriteMock,
  type PolymarketClobWriteOverrides,
} from "./polymarketClobWrite";

/**
 * Polymarket 网络边界 mock（prediction 确定性层 e2e）——ADR-0050 精神，非-HL 数据链版。
 *
 * 拦 prediction context 的三个外部面（judge = docs.polymarket.com）：
 *   - GET  gamma-api.polymarket.com/events   发现（trending `order=volume24hr` / 详情 `slug=`）
 *   - GET  clob.polymarket.com/prices-history 概率历史图
 *   - wss  ws-subscriptions-clob.polymarket.com/ws/market 实时价（book 帧回放）
 *
 * app 跑真实代码（真 mapGammaEvent ACL + PolymarketTransport refcount fanout + domain 投影），
 * 只有网络被伪造。默认夹具含 1 个 binary + 1 个 multi event，足以驱动网格 / 详情 / 搜索 / 收藏旅程。
 */

const GAMMA_EVENTS = /gamma-api\.polymarket\.com\/events(\?|$)/;
/** 跨 event 归组那一发（票 06/13）——与上面那条互斥：`/events/keyset` 不含 `events?`。 */
const GAMMA_EVENTS_KEYSET = /gamma-api\.polymarket\.com\/events\/keyset(\?|$)/;

/** `slowEventSlugs` / `slowSurfaces` 的延迟：够长到能稳定断言那半拍，又不至于让用例慢到讨人嫌。 */
const SLOW_EVENT_DELAY_MS = 1_500;

/** 慢回的等待（两处 seam 共用）。 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
const CLOB_PRICES_HISTORY = /clob\.polymarket\.com\/prices-history/;
/**
 * CLOB 批量概率历史（`POST /batch-prices-history`）——**头条组图 + 详情图**的数据源（`usePriceHistories`）。
 * ⚠️ 与单条 GET `/prices-history` 是**不同端点**：正则 `com/prices-history` 不匹配 `com/batch-prices-history`
 * （前缀 `batch-`），故必须单列一条路由——漏兜 = 图取不到数静默渲 null（头条无图例、详情显「No price history」）。
 */
const CLOB_BATCH_PRICES_HISTORY = /clob\.polymarket\.com\/batch-prices-history/;
const CLOB_BOOK = /clob\.polymarket\.com\/book/;
/**
 * `GET /tick-size?token_id=…`——票据的下单价网格。**与 `/book` 顺带给的 tick 是两回事**：
 * 官方明写「always fetch the tick size rather than assuming a value」，`useTickSize` 独立取。
 * 🔴 曾经在逃：`predictionMock` 里那句「book 顺带白拿 tick，省一次 /tick-size」只对盘口路径成立，
 * 票据照发不误——2026-07-21 密闭网上线后当场抓到夹具的假 token id `9001` 被发给了真实 CLOB。
 */
const CLOB_TICK_SIZE = /clob\.polymarket\.com\/tick-size/;
/** relayer `GET /deployed?address=…&type=WALLET`——门的 deploy 判据（免鉴权 GET，ADR-0067 决策 5）。 */
const RELAYER_DEPLOYED = /relayer-v2\.polymarket\.com\/deployed/;
/**
 * Gamma `GET /markets?clob_token_ids=…`——**挂单行的富化 join**（标题/副标题/图标）。
 * 与 `/events` 是两个不同的 Gamma 面；只有 Orders tab 走它，故此前从未被触及。
 */
const GAMMA_MARKETS_BY_TOKEN = /gamma-api\.polymarket\.com\/markets(\?|$)/;
/**
 * Data API `/trades`（`Last` 冷启动播种）。⚠️ **必须 mock**：不兜 = 冷启动 `Last` 恒 `—`，
 * 而这正是要验的行为之一。真实端只认 `market=<conditionId>` 过滤（`asset` 会被静默忽略）。
 */
const DATA_API_TRADES = /data-api\.polymarket\.com\/trades/;
const POLYMARKET_WS = /ws-subscriptions-clob\.polymarket\.com\/ws\/market/;
/**
 * 自家 BFF `/api/prediction/v1/*` **全部**端点走这一条正则，路径段在 handler 内分派——镜像 `apps/server`
 * 的 `routes/prediction/predictionRoutes.ts`（bespoke crypto/weather 精确匹配在前，其余 key 过 registry 校验）。
 *
 * 🔴 **刻意不逐面枚举**：面的清单是 `PREDICTION_SURFACE_REGISTRY`，枚举一次就要与它同步一次，
 * 而漏一面**不报错**——只是那面打真 gamma（旧实现漏了 finance/economics 两面正是如此）。
 * 一条正则 + registry 校验后，新增面 mock 侧零改动自动可达。
 */
const API_PREDICTION = /\/api\/prediction\//;
/**
 * 自家代理 `/api/prediction/v1/crypto-price`（票 05）—— Price to Beat + 生命周期四态判据。**不是面**：
 * 上面那条通用路由用 registry 校验 key，`crypto-price` 不是合法 key ⇒ 走 `route.fallback()` 落到本条。
 * ⚠️ 本条必须**后于** `API_PREDICTION` 注册（Playwright 按注册倒序匹配，后注册者先被检查）。
 */
const API_CRYPTO_PRICE = /\/api\/prediction\/crypto-price(\?|$)/;
/**
 * 自家 BFF `/api/prediction/v1/updown/windows`（票 03）—— Instance strip 的兄弟窗清单。**不是面**：
 * 同 `crypto-price`，`updown` 过不了上面那条通用路由的 registry 校验 ⇒ `route.fallback()` 落到本条。
 * ⚠️ 本条必须**后于** `API_PREDICTION` 注册（Playwright 按注册倒序匹配，后注册者先被检查）。
 * 🔴 正则含 `windows` 那一段：URL 形状对不齐 = 行静默不渲染而用例全绿（本域前科就是这么来的）。
 */
const API_UPDOWN_WINDOWS = /\/api\/prediction\/updown\/windows(\?|$)/;
/**
 * 自家 BFF `/api/prediction/v1/comments`（票 12）—— 详情页 Discussion 的评论流。**不是面**：
 * 同 `crypto-price`，`comments` 过不了通用路由的 registry 校验 ⇒ `route.fallback()` 落到本条。
 * ⚠️ 本条必须**后于** `API_PREDICTION` 注册（Playwright 按注册倒序匹配，后注册者先被检查）。
 */
const API_COMMENTS = /\/api\/prediction\/comments(\?|$)/;
/**
 * Polymarket RTDS 行情频道（票 03）—— 标的价曲线的**唯一**数据源。
 * ⚠️ 与 market channel 是**两个不同的 host**（`ws-live-data` vs `ws-subscriptions-clob`），
 * 必须单列——漏兜 = 曲线永远空，而「断言曲线本身存在」的用例会红得莫名其妙。
 */
const RTDS_WS = /ws-live-data\.polymarket\.com/;

/** 一个 Yes/No market 的最小 Gamma DTO（outcomes/clobTokenIds/outcomePrices = stringified-JSON）。 */
function yesNoMarket(
  id: string,
  groupItemTitle: string | null,
  yesTokenId: string,
  yesPrice: string,
): Record<string, unknown> {
  const noPrice = (1 - Number(yesPrice)).toFixed(4);
  return {
    id,
    conditionId: `0x${id}`,
    groupItemTitle,
    outcomes: JSON.stringify(["Yes", "No"]),
    clobTokenIds: JSON.stringify([yesTokenId, `${yesTokenId}-no`]),
    outcomePrices: JSON.stringify([yesPrice, noPrice]),
    closed: false,
  };
}

/** moneyline 赛盘 market（两队 + `sportsMarketType: "moneyline"`）——game 卡投影靠它（ADR-0078）。 */
function gameMarket(
  id: string,
  teamA: string,
  priceA: string,
  teamB: string,
  priceB: string,
): Record<string, unknown> {
  return {
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    sportsMarketType: "moneyline",
    outcomes: JSON.stringify([teamA, teamB]),
    clobTokenIds: JSON.stringify([`${id}-a`, `${id}-b`]),
    outcomePrices: JSON.stringify([priceA, priceB]),
    closed: false,
  };
}

/**
 * 三向盘的**一条腿**（足球，票 04）：`sportsMarketType: "moneyline"` 但两侧是 **Yes/No**，腿名在
 * `groupItemTitle`（队名逐字 / `Draw (A vs. B)`）。**Yes 侧才是「这一支赢」**，No 侧投影时丢弃。
 */
function threeWayLeg(
  id: string,
  groupItemTitle: string,
  yesPrice: string,
): Record<string, unknown> {
  return { ...yesNoMarket(id, groupItemTitle, `${id}-y`, yesPrice), sportsMarketType: "moneyline" };
}

/**
 * 让分 / 大小分赛盘 market（票 03）——三档赔率格的 SPREAD / TOTAL 两列靠它。
 *
 * ⚠️ **同档要挂多条候选**：一条的话「主线选取」在端到端这一层等于没测（取哪条都对）。
 * `competitive` 逐条不同，主线 = 最高那条（`selectMainLine`）。
 */
function lineMarket(
  id: string,
  sportsMarketType: string,
  line: number,
  competitive: number,
  sides: readonly [[string, string], [string, string]],
): Record<string, unknown> {
  return {
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    sportsMarketType,
    line,
    competitive,
    volumeNum: 1000,
    liquidityNum: 1000,
    outcomes: JSON.stringify(sides.map(([label]) => label)),
    clobTokenIds: JSON.stringify([`${id}-a`, `${id}-b`]),
    outcomePrices: JSON.stringify(sides.map(([, price]) => price)),
    closed: false,
  };
}

/**
 * 赛事双方资料（`teams[]`）——game 卡的队标 / 展示名 / 比分归位靠它（PRD D6/D7）。
 *
 * ⚠️ 队标走 **data: URI**：确定性层是 deny-by-default 的网络网，指向真实 host 的图会被拦成加载失败
 * ⇒ 卡上永远是占位盘，「真图那一支」在布局闸里等于没测。
 *
 * `alias` 逐队不同（一队有一队无）：两队同值时「把第一队广播给两侧」这类错映射恒绿。
 * `record`（战绩）同理逐队不同，且**默认给全零占位** `"0-0"`——上游对没有战绩概念的项目填的就是它，
 * 行式卡须把它当成「没有」（判据在 domain `normalizeTeamRecord`）。
 */
function gameTeams(
  a: readonly [name: string, alias: string | null, color?: string | undefined, record?: string],
  b: readonly [name: string, alias: string | null, color?: string | undefined, record?: string],
): Record<string, unknown>[] {
  const logo =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Ccircle cx='14' cy='14' r='14' fill='%23888'/%3E%3C/svg%3E";
  return [a, b].map(([name, alias, color, record]) => ({
    name,
    alias,
    logo,
    color: color ?? null,
    record: record ?? "0-0",
  }));
}

/**
 * 默认 Trending 夹具：1 multi（大选）+ 1 binary（BTC）event。
 *
 * ⚠️ **顺序即契约**：真实发现调用是 `order=volume24hr` **降序**，而 headline = 首个可渲染卡片
 * （ADR-0065 / 票 05）。故夹具须按 volume24hr 降序排（大选 25M > BTC 5M）——乱序的夹具会让
 * headline 挑中一个并非最活跃的事件，把「首个即最活跃」这条不变式测成假绿。
 * ⇒ 头条 = 大选（multi，够格当头条的多结果事件），网格 = BTC。
 */
/** multi event（3 腿大选）——默认夹具里 volume24hr 最高 ⇒ 头条。 */
export const ELECTION_EVENT: Record<string, unknown> = {
  id: "evt-election",
  slug: "who-wins-the-election",
  title: "Who wins the presidential election?",
  image: null,
  icon: null,
  endDate: "2026-11-03T00:00:00Z",
  volume: 900_000_000,
  volume24hr: 25_000_000,
  liquidity: 4_000_000,
  negRisk: true,
  // 一级导航按 tag 过滤（`?tag_slug=`）——夹具带 tags 才能验分类过滤真的换了查询。
  tags: [{ id: "t-geo", label: "Geopolitics", slug: "geopolitics" }],
  markets: [
    yesNoMarket("m-alice", "Alice", "2001", "0.55"),
    yesNoMarket("m-bob", "Bob", "2002", "0.40"),
    yesNoMarket("m-carol", "Carol", "2003", "0.05"),
  ],
};

/** binary event（BTC）——单独喂时即头条，用于覆盖头条的 binary 形态。 */
export const BTC_EVENT: Record<string, unknown> = {
  id: "evt-btc",
  slug: "will-btc-hit-100k",
  title: "Will BTC hit $100k by year end?",
  image: null,
  icon: null,
  endDate: "2026-12-31T00:00:00Z",
  volume: 100_000_000,
  volume24hr: 5_000_000,
  liquidity: 800_000,
  negRisk: false,
  tags: [{ id: "t-crypto", label: "Crypto", slug: "crypto" }],
  markets: [yesNoMarket("m-btc", null, "1001", "0.62")],
};

export const DEFAULT_TRENDING_EVENTS: readonly Record<string, unknown>[] = assertVolumeDescending([
  ELECTION_EVENT,
  BTC_EVENT,
]);

/**
 * 夹具必须按 `volume24hr` 降序——真实发现调用是 `order=volume24hr` 降序，而 headline = 首个可渲染卡片。
 * 乱序的夹具会让 headline 挑中一个并非最活跃的事件，把「首个即最活跃」这条不变式**测成假绿**。
 * 上面那句 ⚠️ 注释原先是唯一的守卫；这里让它在**加载夹具时**就炸，而不是等某条断言莫名其妙地过。
 */
function assertVolumeDescending(
  events: readonly Record<string, unknown>[],
): readonly Record<string, unknown>[] {
  const volumes = events.map((e) => Number(e["volume24hr"] ?? 0));
  const sorted = volumes.every((v, i) => i === 0 || volumes[i - 1]! >= v);
  if (!sorted) {
    throw new Error(
      `e2e 夹具未按 volume24hr 降序（实际 [${volumes.join(", ")}]）——headline = 首个可渲染卡片，` +
        `乱序会让「首个即最活跃」这条不变式被测成假绿。请按降序排列夹具。`,
    );
  }
  return events;
}

// ── crypto bespoke surface（BFF `/api/prediction/v1/crypto`，票 05-07）──────────────────────────

/** 一个 Up/Down market（updown 盘：两侧 label = Up/Down，非 Yes/No）。 */
function upDownMarket(id: string, upTokenId: string, upPrice: string): Record<string, unknown> {
  const downPrice = (1 - Number(upPrice)).toFixed(4);
  return {
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    outcomes: JSON.stringify(["Up", "Down"]),
    clobTokenIds: JSON.stringify([upTokenId, `${upTokenId}-down`]),
    outcomePrices: JSON.stringify([upPrice, downPrice]),
    closed: false,
  };
}

/**
 * 一个**已结算**的 Up/Down market：`outcomePrices` 钉到 `1`/`0`（D6 双条件的另一半 = event 级 `closed`）。
 * 胜负 pill 的绿↑/红↓ 就是从这里长出来的。
 */
function settledUpDownMarket(
  id: string,
  upTokenId: string,
  winner: "up" | "down",
): Record<string, unknown> {
  return {
    ...upDownMarket(id, upTokenId, winner === "up" ? "1" : "0"),
    outcomePrices: JSON.stringify(winner === "up" ? ["1", "0"] : ["0", "1"]),
    closed: true,
  };
}

/** tags 定型成 BFF 线格式（`[{slug}]`）。 */
const tags = (...slugs: string[]) => slugs.map((slug) => ({ slug }));

/**
 * crypto surface 默认夹具（3 事件覆盖三卡型 + facet/type 分桶）：
 * - BTC updown 5M（tags: bitcoin,5M,up-or-down）→ updown 卡
 * - BTC hit-price（tags: bitcoin,hit-price）→ binary 卡
 * - ETH multi-strikes（tags: ethereum,multi-strikes；2 腿）→ multi 卡
 * 按 volume24hr 降序（BFF 语义）。
 */
/**
 * updown 夹具的窗口终点。**夹具的 `endDate` 由它派生**（`UPDOWN_WINDOW_END_ISO`），不再两处各写一遍
 * 同一个日期串——原先靠一句「改夹具日期时必须一起改」的注释维系，那是等着被踩的。
 */
const UPDOWN_WINDOW_END_MS = Date.parse("2099-01-01T00:00:00Z");
const UPDOWN_WINDOW_END_ISO = new Date(UPDOWN_WINDOW_END_MS).toISOString();
/**
 * updown 夹具的窗口**起点** = `endDate − cadence`（夹具 cadence tag = `5M`）。
 *
 * 🔴 **RTDS 帧的时间戳必须落在 [起点, 终点] 内**，否则 feed 的 `isWithinWindow` 会把它们
 * 全部当作「不属于本窗口」剔掉 ⇒ 曲线空、而断言曲线存在的用例红得毫无线索。
 */
const UPDOWN_WINDOW_START_MS = UPDOWN_WINDOW_END_MS - 5 * 60_000;
/**
 * 窗口起始价 = Price to Beat。**代理夹具与 RTDS 回填首点必须用同一个值**——
 * 两者本就是同一个量的两个来源（真实环境实测逐位相同）。
 *
 * 🔴 不一致的话 WS 语义金丝雀会在每次 e2e 里报警。那种「跑起来总有一条红日志但其实没事」
 * 的状态会训练人忽略告警，等真的换源漂移时没人再看它。
 */
const UPDOWN_OPEN_PRICE = 65_869.34813;

/**
 * 「已到期未结算」夹具的窗口——必须是**已过去**的窗口（该态的判据是「窗口终点已过 + 服务端未宣告完成」，
 * 而服务端表示与直播态不可区分 ⇒ 只能靠日期造）。
 */
const AWAITING_WINDOW_END_MS = Date.parse("2020-01-01T00:00:00Z");
const AWAITING_WINDOW_START_MS = AWAITING_WINDOW_END_MS - 5 * 60_000;

export const CRYPTO_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "cm-btc-updown",
    slug: "btc-up-or-down-today",
    title: "Bitcoin Up or Down today?",
    image: null,
    icon: null,
    endDate: UPDOWN_WINDOW_END_ISO, // 远期 ⇒ 倒计时恒有值（不退化）；与 RTDS 帧窗口同源
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    tags: tags("crypto", "bitcoin", "5M", "up-or-down"),
    markets: [upDownMarket("cm-btc-updown-m", "9001", "0.58")],
  },
  {
    id: "cm-btc-hit",
    slug: "btc-hit-100k",
    title: "Will Bitcoin hit $100k?",
    image: null,
    icon: null,
    endDate: "2026-12-31T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    tags: tags("crypto", "bitcoin", "hit-price"),
    markets: [yesNoMarket("cm-btc-hit-m", null, "9101", "0.44")],
  },
  {
    id: "cm-eth-strikes",
    slug: "eth-above-below",
    title: "Ethereum price range?",
    image: null,
    icon: null,
    endDate: "2026-12-31T00:00:00Z",
    volume: 10_000_000,
    volume24hr: 1_000_000,
    liquidity: 200_000,
    negRisk: true,
    tags: tags("crypto", "ethereum", "multi-strikes"),
    markets: [
      yesNoMarket("cm-eth-a", "$2000-3000", "9201", "0.30"),
      yesNoMarket("cm-eth-b", "$3000-4000", "9202", "0.25"),
    ],
  },
];

/**
 * 「已到期未结算」用的 updown 事件——与 `CRYPTO_SURFACE_EVENTS[0]` 同形，只把 `endDate` 挪到过去。
 * 该态的服务端表示与直播态**不可区分**（findings/02 §B），故只能靠窗口日期造出来。
 */
export const AWAITING_UPDOWN_EVENT: Record<string, unknown> = {
  ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
  id: "cm-btc-updown-awaiting",
  slug: "btc-up-or-down-awaiting",
  endDate: new Date(AWAITING_WINDOW_END_MS).toISOString(),
};

/**
 * 「已结算窗**冷加载**」夹具（票 06）——回看历史窗的主场景：用户直接深链进一个早就收了的窗。
 *
 * 🔴 窗口刻意**避开 WS mock 播种的那两段**（`AWAITING_WINDOW_START_MS` / `UPDOWN_WINDOW_START_MS`）：
 * 所有回填点都会被 feed 的 `isWithinWindow` 剔掉 ⇒ buffer 为空 = 真实的冷加载。用已有的
 * awaiting 夹具是不行的——那一段有播种点，走的是「热停留冻结曲线」那条分支（本票明确不改它）。
 */
const SETTLED_WINDOW_END_MS = Date.parse("2021-06-01T00:00:00Z");

export const SETTLED_UPDOWN_EVENT: Record<string, unknown> = {
  ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
  id: "cm-btc-updown-settled",
  slug: "btc-up-or-down-settled",
  endDate: new Date(SETTLED_WINDOW_END_MS).toISOString(),
};

/**
 * 「已裁决 binary 盘」夹具（Addendum 11）——侧栏该出结束卡而不是下单票据。
 *
 * 🔴 判据是 market 级 `closed` + `outcomePrices` 的 **1/0**，两者缺一不可：`closed` 定「结束了没」，
 * 1/0 定「谁赢」。实测已裁决盘 Gamma 就是这么给的（4/4，multi 逐腿亦然），
 * 见 `.scratch/prediction-market-ended/FINDINGS.md`。
 */
export const RESOLVED_BINARY_EVENT: Record<string, unknown> = {
  id: "cm-btc-hit-resolved",
  slug: "btc-hit-100k-resolved",
  title: "Will Bitcoin hit $100k?",
  image: null,
  icon: null,
  endDate: "2026-01-31T00:00:00Z",
  volume: 20_000_000,
  volume24hr: 0,
  liquidity: 0,
  negRisk: false,
  tags: tags("crypto", "bitcoin", "hit-price"),
  markets: [
    {
      id: "cm-btc-hit-resolved-m",
      conditionId: "0xcm-btc-hit-resolved-m",
      groupItemTitle: null,
      outcomes: JSON.stringify(["Yes", "No"]),
      clobTokenIds: JSON.stringify(["9301", "9301-no"]),
      // 赢家 = Yes（价恰为 1）；输家 0。**不是** 0.99——那只是市场定价，不是结果。
      outcomePrices: JSON.stringify(["1", "0"]),
      closed: true,
    },
  ],
};

/**
 * `Go to live market` 夹具（票 07 / B8）：**slug 必须是真形态**——按钮的目标由 Window slug codec
 * 从本页 slug 算出来（零请求），而上面那些合成 slug（`btc-up-or-down-prev-1`）codec 一律解不开
 * ⇒ 拿它们测，按钮恒不出现而用例「绿着」。
 *
 * 取 **daily** 档（`<全名>-up-or-down-on-<月>-<日>-<年>`）不取 5M：live 窗的边界一天才动一次，
 * 而 5M 档每 5 分钟换窗 ⇒ 夹具在模块加载时算出的 live slug 会在跨界的那一跑里失配（真 flake）。
 *
 * 🔴 live 那条 slug 用 `liveInstanceTargetSlug` **自己**算：这里要的只是「codec 认为哪个是 live 窗」，
 * 编码本身的正确性归 `seriesWindows.test.ts` 与 live 契约测试（能在低层抓的不上高层，ADR-0051）。
 */
const GO_TO_LIVE_PAST_SLUG = "bitcoin-up-or-down-on-january-2-2020";
export const GO_TO_LIVE_LIVE_SLUG = liveInstanceTargetSlug(
  GO_TO_LIVE_PAST_SLUG,
  "daily",
  Date.now(),
)!;

export const GO_TO_LIVE_EVENTS: readonly Record<string, unknown>[] = [
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-daily-past",
    slug: GO_TO_LIVE_PAST_SLUG,
    // daily 档的窗口终点 = ET 12:00pm（冬令时 17:00Z）；这一天早已过去。
    endDate: "2020-01-02T17:00:00Z",
    tags: tags("crypto", "bitcoin", "daily", "up-or-down"),
    closed: true,
    markets: [settledUpDownMarket("cm-btc-updown-daily-past-m", "9040", "up")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-daily-live",
    slug: GO_TO_LIVE_LIVE_SLUG,
    // 终点落在未来（这一格是不是 live 由 codec 按 slug 判，`endDate` 只喂页面读数）。
    endDate: UPDOWN_WINDOW_END_ISO,
    tags: tags("crypto", "bitcoin", "daily", "up-or-down"),
    markets: [upDownMarket("cm-btc-updown-daily-live-m", "9041", "0.58")],
  },
];

/**
 * 「**可解码的未来窗**」夹具（ADR-0065 A-18 降级闸）。
 *
 * 🔴 三个条件缺一不可，既有夹具一个都凑不齐：
 * ① slug 解得开 ⇒ `liveInstanceTargetSlug` 算得出**别的** live 窗（本页不是它）；
 * ② `endDate` 在未来 ⇒ 倒计时非空；
 * ③ 配 `failCryptoPrice` ⇒ 服务端 phase 为 null。
 *
 * 三者同时成立时，「clock 有就渲 clock」那种写法会让大时钟顶掉回归入口——恰好在降级态里抽掉
 * 唯一一条回到能交易那一盘的路。`GO_TO_LIVE_EVENTS` 的历史窗满足 ① 但 `endDate` 早已过去（②
 * 不成立，时钟本就不渲），拿它当夹具这条闸恒绿。
 *
 * 独立成一份而不是塞进 `GO_TO_LIVE_EVENTS`：那组夹具的 chip 段被别的用例按下标断言。
 */
export const FUTURE_WINDOW_SLUG = liveInstanceTargetSlug(
  GO_TO_LIVE_PAST_SLUG,
  "daily",
  Date.now() + 3 * 24 * 60 * 60_000,
)!;

export const FUTURE_WINDOW_EVENTS: readonly Record<string, unknown>[] = [
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-daily-future",
    slug: FUTURE_WINDOW_SLUG,
    endDate: new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString(),
    tags: tags("crypto", "bitcoin", "daily", "up-or-down"),
    markets: [upDownMarket("cm-btc-updown-daily-future-m", "9042", "0.44")],
  },
];

/**
 * Instance strip 用的**兄弟窗夹具**（票 03/04/05）：锚（`CRYPTO_SURFACE_EVENTS[0]`）前后各 12 个窗
 * ⇒ 行上排出 pill `-6..-3` + chip `-2 · -1 · 锚 · +1`，**放不下的两头各进一个下拉**
 * （`Past▾` 吃 `-12..-7`、`More▾` 吃 `+2..+12`），且**锚 = live**（它是 `endMs > now` 里最早的）。
 * 深度取满是刻意的：只放两三条时「全部收进 / 不分页 / 弹层滚得动」三条断言都恒绿。
 *
 * 🔴 **未来那格的 `%Up` 与锚刻意不同**（71% vs 58%）：e2e 要断言的是「点了 chip **整页读数真的跟着变**」，
 * 而 h1 走 `useUpDownTitle`（`BTC Up or Down 5m`）在同系列各窗上**逐字相同** ⇒ 拿标题当判据等于没断言。
 */
export const UPDOWN_SIBLING_EVENTS: readonly Record<string, unknown>[] = [
  // ── `Past▾` 段（票 05）：pill 段之前的窗——行上放不下，**全部**收进下拉，不分页 ────────────
  //    深度取满 `-12..-7`（端点 `WINDOW_SIBLING_RANGE` 的过去侧）：只放两条的话「全部收进」与
  //    「不分页」两条都测不出来。全部已结算 ⇒ 条目上都有胜负图标。
  ...Array.from({ length: 6 }, (_, i) => {
    const offset = 12 - i; // -12 … -7，oldest→newest
    return {
      ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
      id: `cm-btc-updown-prev-${offset}`,
      slug: `btc-up-or-down-prev-${offset}`,
      endDate: new Date(
        Date.parse("2019-12-31T23:30:00Z") - (offset - 6) * 5 * 60_000,
      ).toISOString(),
      closed: true,
      markets: [
        settledUpDownMarket(
          `cm-btc-updown-prev-${offset}-m`,
          `90${30 + i}`,
          i % 2 === 0 ? "up" : "down",
        ),
      ],
    };
  }),
  // ── pill 段（`-6..-3`，票 04）：三个已结算 + 一个「已结束但官方还没 resolve」的旧窗 ──────────
  // 🔴 最后那个（`prev-3`）是 US 8 的落点：`closed:false` + **市场最后成交价**（不是 null、不是 0/0）
  //    ⇒ 必须渲成中性，绝不能被「哪个数大谁赢」渲成一个确定的胜负。
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-6",
    slug: "btc-up-or-down-prev-6",
    endDate: "2019-12-31T23:30:00Z",
    closed: true,
    markets: [settledUpDownMarket("cm-btc-updown-prev-6-m", "9016", "down")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-5",
    slug: "btc-up-or-down-prev-5",
    endDate: "2019-12-31T23:35:00Z",
    closed: true,
    markets: [settledUpDownMarket("cm-btc-updown-prev-5-m", "9015", "up")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-4",
    slug: "btc-up-or-down-prev-4",
    endDate: "2019-12-31T23:40:00Z",
    closed: true,
    markets: [settledUpDownMarket("cm-btc-updown-prev-4-m", "9014", "up")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-3",
    slug: "btc-up-or-down-prev-3",
    endDate: "2019-12-31T23:50:00Z",
    markets: [
      {
        ...upDownMarket("cm-btc-updown-prev-3-m", "9010", "0.0005"),
        // 票 01 实测样本：已结束、尚未结算的窗返回的是最后成交价。
        outcomePrices: JSON.stringify(["0.0005", "0.9995"]),
      },
    ],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-2",
    slug: "btc-up-or-down-prev-2",
    endDate: "2019-12-31T23:55:00Z",
    markets: [upDownMarket("cm-btc-updown-prev-2-m", "9011", "0.31")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-prev-1",
    slug: "btc-up-or-down-prev-1",
    endDate: "2020-01-01T00:00:00Z",
    markets: [upDownMarket("cm-btc-updown-prev-1-m", "9012", "0.42")],
  },
  {
    ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
    id: "cm-btc-updown-next",
    slug: "btc-up-or-down-next",
    endDate: new Date(UPDOWN_WINDOW_END_MS + 5 * 60_000).toISOString(),
    markets: [upDownMarket("cm-btc-updown-next-m", "9013", "0.71")],
  },
  // ── `More▾` 段（票 05）：`+1` 已被 chip 占用 ⇒ `+2..+12` 共 11 条全进下拉。
  //    条数照票 01 实测的 5M 上架深度取满（B10 那张表）——**长到会溢出**才测得到「弹层滚轮可用」，
  //    2 条的下拉滚不起来，那种断言恒绿。未结算 ⇒ 无胜负方向（US 8）。
  //    🔴 `+2` 的 `%Up` 刻意与锚不同（19%）：断言「点下拉里的条目 → 整页读数真的跟着换窗」。
  ...Array.from({ length: 11 }, (_, i) => {
    const offset = i + 2;
    return {
      ...(CRYPTO_SURFACE_EVENTS[0] as Record<string, unknown>),
      id: `cm-btc-updown-next-${offset}`,
      slug: `btc-up-or-down-next-${offset}`,
      endDate: new Date(UPDOWN_WINDOW_END_MS + offset * 5 * 60_000).toISOString(),
      markets: [
        upDownMarket(
          `cm-btc-updown-next-${offset}-m`,
          `90${19 + i}`,
          offset === 2 ? "0.19" : "0.23",
        ),
      ],
    };
  }),
];

// ── BFF 读聚合：喂夹具、跑真投影 ────────────────────────────────────────────────────────────

/**
 * 一次 BFF surface 应答 = **夹具 DTO → 真 ACL → 真投影 → 分页 → 裁形状**。
 *
 * 🔴 **分桶谓词绝不在 e2e 里重写**（本函数的全部理由）：mock 曾自持 6 份迷你投影，其中 weather 那份
 * 连「灾害桶 = tag ∪ 标题、火山只按标题、桶彼此重叠」这套**被两轮 diagnosing-bugs 改过**的规则都
 * 抄了一遍。抄本与正本一旦分叉，**e2e 全绿地测着旧语义**——mock 撒的谎里最贵的一种。
 * 现在分桶只有一个实现（`projectSurface` / `projectCryptoSurface` / `projectWeatherSurface`），
 * e2e 与 BFF 共用；夹具只负责「有哪些事件」，不负责「它们怎么归档」。
 *
 * 网格线格式：内核 `shapeEventDto` 是从原始 DTO 裁子集，而夹具本就是 Gamma 形状 ⇒ 按 id 取回原 DTO
 * 即等价（客户端照样过 `mapGammaEvent` 复原）。
 */
const GRID_LIMIT = 20; // = 内核 DEFAULT_GRID_LIMIT（官网 `_l=20`）

function surfaceResponse(
  dtos: readonly Record<string, unknown>[],
  project: (
    events: readonly PredictionEvent[],
    now: Date,
  ) => {
    facets: Readonly<Record<string, number>>;
    matched: readonly PredictionEvent[];
    total: number;
  },
  options: {
    offset: number;
    now: Date;
    select?: (events: readonly PredictionEvent[], now: Date) => readonly PredictionEvent[];
  },
): Record<string, unknown> {
  const { offset, now, select } = options;
  const mapped = dtos
    .map((dto) => mapGammaEvent(dto as unknown as GammaEventDto))
    .filter((e): e is PredictionEvent => e !== null);
  const working = select ? select(mapped, now) : mapped;

  const { facets, matched, total } = project(working, now);

  const page = matched.slice(offset, offset + GRID_LIMIT);
  const byId = new Map(dtos.map((dto) => [String(dto["id"]), dto]));
  return {
    facets,
    events: page.map((e) => byId.get(e.id) ?? {}),
    total,
    // 真分页语义（旧的迷你实现恒 `false` 且无视 offset——「翻页到底」这条旅程当时根本测不出来）。
    hasMore: offset + page.length < total,
  };
}

/**
 * Trending 响应里的 `hotTopics` 段（ADR-0086 D6）——**跑内核真投影 + 内核真线格式**，同 `surfaceResponse`
 * 的分桶。
 *
 * 🔴 夹具**不能自带一份榜、也不能自己拼线格式**：前者等于把排序、剔零、成员判据（🔴 union/root-universe
 * 那套，不是同名 tag）换成夹具作者的想象；后者绕过 `HotTopicWireGate` 那道编译期闸 ⇒ 新增字段时夹具静默
 * 漏发。两种都让判据写错时 e2e 照样绿。
 */
function hotTopicsWire(dtos: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const events = dtos
    .map((dto) => mapGammaEvent(dto as unknown as GammaEventDto))
    .filter((e): e is PredictionEvent => e !== null);
  return projectHotTopics(events, PREDICTION_HOT_TOPIC_CANDIDATES).map(shapeHotTopicDto);
}

// ── weather bespoke surface（BFF `/api/prediction/v1/weather`，票 02/03）────────────────────────────

/**
 * weather surface 默认夹具（照实况事件形状，ADR-0075）：温度事件是 **multi**（候选 °C 行），降水/疫情/气候
 * 是 **binary**。按 volume24hr 降序（BFF 语义）。tags 用**真实 gamma slug**（`highest-temperature` 非 URL
 * 别名 `high-temperature`）——BFF 分桶谓词认真实 tag。含 global 余项（`climate`，无具体桶 tag）。
 */
export const WEATHER_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "wx-tokyo-high",
    slug: "tokyo-high-temp-today",
    title: "Highest temperature in Tokyo today?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 15_000_000,
    volume24hr: 1_500_000,
    liquidity: 300_000,
    negRisk: true,
    tags: tags("weather", "highest-temperature", "daily-temperature"),
    markets: [
      yesNoMarket("wx-tokyo-26", "26°C", "7001", "0.62"),
      yesNoMarket("wx-tokyo-27", "27°C", "7002", "0.30"),
    ],
  },
  {
    id: "wx-nyc-high",
    slug: "nyc-high-temp-today",
    title: "Highest temperature in NYC today?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 12_000_000,
    volume24hr: 1_200_000,
    liquidity: 250_000,
    negRisk: true,
    tags: tags("weather", "highest-temperature", "daily-temperature"),
    markets: [
      yesNoMarket("wx-nyc-30", "30°C", "7101", "0.55"),
      yesNoMarket("wx-nyc-31", "31°C", "7102", "0.20"),
    ],
  },
  {
    id: "wx-london-low",
    slug: "london-low-temp-today",
    title: "Lowest temperature in London today?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 8_000_000,
    volume24hr: 800_000,
    liquidity: 150_000,
    negRisk: true,
    tags: tags("weather", "lowest-temperature", "daily-temperature"),
    markets: [
      yesNoMarket("wx-london-14", "14°C", "7201", "0.48"),
      yesNoMarket("wx-london-15", "15°C", "7202", "0.30"),
    ],
  },
  {
    id: "wx-rain-tokyo",
    slug: "rain-tokyo-tomorrow",
    title: "Will it rain in Tokyo tomorrow?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 5_000_000,
    volume24hr: 500_000,
    liquidity: 100_000,
    negRisk: false,
    tags: tags("weather", "precipitation"),
    markets: [yesNoMarket("wx-rain-m", null, "7301", "0.40")],
  },
  {
    id: "wx-pandemic",
    slug: "new-pandemic-2026",
    title: "New pandemic declared in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 4_000_000,
    volume24hr: 400_000,
    liquidity: 90_000,
    negRisk: false,
    tags: tags("pandemics"),
    markets: [yesNoMarket("wx-pandemic-m", null, "7401", "0.12")],
  },
  {
    id: "wx-global",
    slug: "hottest-year-2026",
    title: "Hottest year on record in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 3_000_000,
    volume24hr: 300_000,
    liquidity: 80_000,
    negRisk: false,
    // 无具体桶 tag（仅 climate）⇒ 落 Global 余项桶。
    tags: tags("climate", "climate-science"),
    markets: [yesNoMarket("wx-global-m", null, "7501", "0.55")],
  },
];

// ── tech bespoke surface（BFF `/api/prediction/v1/tech`，票 01/02，ADR-0076）─────────────────────────

/**
 * tech surface 默认夹具（照 findings/01 形状）：**桶重叠** event（gpt6 挂 ai+big-tech+openai 落三桶）
 * + 单桶 event（science）+ 长尾单桶（tiktok=1）。全是 binary Yes/No。按 volume24hr 降序（BFF 语义）。
 * tags 用**真实 gamma slug**（= URL slug，tech 无别名，ADR-0076 D3）。
 */
export const TECH_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "tech-gpt6",
    slug: "gpt6-released-by-eoy",
    title: "GPT-6 released by end of year?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    // 桶重叠：同一 event 挂 3 个 tech tag → 落 ai / big-tech / openai 三桶（Σ子档 > all）。
    tags: tags("ai", "big-tech", "openai"),
    markets: [yesNoMarket("tech-gpt6-m", null, "8001", "0.35")],
  },
  {
    id: "tech-openai-val",
    slug: "openai-valuation-1t",
    title: "OpenAI valuation hits $1T by December?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    tags: tags("ai", "openai"),
    markets: [yesNoMarket("tech-openai-m", null, "8101", "0.28")],
  },
  {
    id: "tech-science",
    slug: "fusion-net-energy-2026",
    title: "Net-positive fusion energy demonstrated in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 10_000_000,
    volume24hr: 1_000_000,
    liquidity: 200_000,
    negRisk: false,
    tags: tags("science"),
    markets: [yesNoMarket("tech-science-m", null, "8201", "0.15")],
  },
  {
    id: "tech-tiktok",
    slug: "tiktok-us-ban-2026",
    title: "TikTok banned in the US in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 5_000_000,
    volume24hr: 500_000,
    liquidity: 100_000,
    negRisk: false,
    // 长尾单桶（验 tiktok=1 侧栏计数 === 网格卡片数）。
    tags: tags("tiktok"),
    markets: [yesNoMarket("tech-tiktok-m", null, "8301", "0.22")],
  },
];

/**
 * 迷你版 `projectTechSurface`（e2e 自足，不引内核）：镜像 `techTaxonomy`——12 个 facet tag 各一桶、
 * slug=tag identity、**桶重叠非 partition、无 Global 余项桶**（ADR-0076）。counts 遍历全 12 档、
 * grid 按 facet 过滤。All = 去重工作集条数（夹具已按 id 去重，直接 length）。
 */
// ── culture bespoke surface（BFF `/api/prediction/v1/culture`，票 01/02；tech 孪生 ADR-0076）──────────

/**
 * culture surface 默认夹具（照 findings/01 形状）：**桶重叠** event（trial 挂 celebrities+courts 落两桶、
 * popstar 挂 celebrities+music+awards 落三桶）+ 单桶 event（art）+ 长尾单桶（eurovision=1）。全是 binary
 * Yes/No。按 volume24hr 降序（BFF 语义）。tags 用**真实 gamma slug**（= URL slug，culture 无别名，含 label≠slug
 * 的 `tweets-markets`——但本夹具用 celebrities/courts 等验重叠即可）。
 */
export const CULTURE_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "cu-trial",
    slug: "celebrity-convicted-2026",
    title: "Celebrity defendant convicted in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    // 桶重叠：同一 event 挂 celebrities+courts → 落两桶（Σ子档 > all）。
    tags: tags("celebrities", "courts"),
    markets: [yesNoMarket("cu-trial-m", null, "9001", "0.35")],
  },
  {
    id: "cu-popstar",
    slug: "pop-star-album-of-the-year",
    title: "Pop star wins Album of the Year?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    // 桶重叠：celebrities+music+awards → 落三桶。
    tags: tags("celebrities", "music", "awards"),
    markets: [yesNoMarket("cu-popstar-m", null, "9101", "0.28")],
  },
  {
    id: "cu-art",
    slug: "banksy-artwork-record",
    title: "Banksy artwork sells for over $10M in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 10_000_000,
    volume24hr: 1_000_000,
    liquidity: 200_000,
    negRisk: false,
    tags: tags("art"),
    markets: [yesNoMarket("cu-art-m", null, "9201", "0.15")],
  },
  {
    id: "cu-eurovision",
    slug: "eurovision-2026-winner",
    title: "Sweden wins Eurovision 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 5_000_000,
    volume24hr: 500_000,
    liquidity: 100_000,
    negRisk: false,
    // 长尾单桶（验 eurovision=1 侧栏计数 === 网格卡片数）。
    tags: tags("eurovision"),
    markets: [yesNoMarket("cu-eurovision-m", null, "9301", "0.22")],
  },
];

/**
 * 迷你版 `projectCultureSurface`（e2e 自足，不引内核）：镜像 `cultureTaxonomy`——14 个 facet tag 各一桶、
 * slug=tag identity、**桶重叠非 partition、无 Global 余项桶**。counts 遍历全 14 档、grid 按 facet 过滤。
 * All = 去重工作集条数（夹具已按 id 去重，直接 length）。
 */
/** 概率历史点：t（unix 秒）+ p（0..1）。造一小段上行曲线。 */
const DEFAULT_PRICE_HISTORY = {
  history: [
    { t: 1_760_000_000, p: 0.5 },
    { t: 1_760_003_600, p: 0.54 },
    { t: 1_760_007_200, p: 0.58 },
    { t: 1_760_010_800, p: 0.62 },
  ],
};

/**
 * `GET /book` 夹具（盘口面）。
 *
 * ⚠️ **档位序照【线上真实序】写：bids 价【升】序 / asks 价【降】序——最优价在【末档】。**
 * 官方文档写的是相反顺序、**文档是错的**（ADR-0065 Addendum 4，本仓照抄它错过一次、酿成静默 bug）。
 * **别照文档「修正」这份夹具**——它照真实序写，才能真的验到 ACL 的归一（照错序写会与实现共谋恒绿）。
 *
 * BTC 那对 token 给两本**读数可区分**的账，切侧才有得断言：Yes 最优卖 62.1¢ / No 最优卖 38.1¢。
 */
const BTC_YES_BOOK = {
  bids: [
    { price: "0.610", size: "2000" },
    { price: "0.619", size: "3000" }, // 末档 = 最优买
  ],
  asks: [
    { price: "0.630", size: "4000" },
    { price: "0.621", size: "5000" }, // 末档 = 最优卖
  ],
};
const BTC_NO_BOOK = {
  bids: [
    { price: "0.370", size: "1000" },
    { price: "0.379", size: "1500" },
  ],
  asks: [
    { price: "0.390", size: "2000" },
    { price: "0.381", size: "2500" },
  ],
};
/** 其余 token（大选各腿）的兜底账——不为它们断言读数，只要别 404 成错误态。 */
const GENERIC_BOOK = {
  bids: [{ price: "0.540", size: "100" }],
  asks: [{ price: "0.560", size: "100" }],
};

/**
 * updown 盘（`9001` = Up / `9001-down` = Down）的两本账，读数与 binary 那对**互不重叠**，
 * 切 `Trade Up` / `Trade Down` 才有得断言：Up 最优卖 71.2¢ / Down 最优卖 29.2¢。
 * 档位序同样照**线上真实序**（bids 升 / asks 降，最优价在末档）。
 */
const BTC_UP_BOOK = {
  bids: [
    { price: "0.700", size: "80" },
    { price: "0.708", size: "120" }, // 末档 = 最优买
  ],
  asks: [
    { price: "0.720", size: "60" },
    { price: "0.712", size: "150" }, // 末档 = 最优卖
  ],
};
const BTC_DOWN_BOOK = {
  bids: [
    { price: "0.280", size: "150" },
    { price: "0.288", size: "60" },
  ],
  asks: [
    { price: "0.300", size: "120" },
    { price: "0.292", size: "80" },
  ],
};

/**
 * MLB 那行 **SPREAD / TOTAL 主线**的四条 token（票 07：三档全部接实时价）。
 *
 * 🔴 **四本两两不同、且同档两侧刻意不互补**（41+63 / 36+58 都 ≠ 100）：落回 `GENERIC_BOOK` 的话四格
 * 全印 55¢，「每格订的是自己那条 token」恒绿；写成互补对的话「一侧取补数」这种错接线也恒绿。
 * 🔴 读数**刻意与那一发 REST 快照不同**（快照是 44/56/47/53）：两者相等的话，「实时价接上了」与
 * 「还在印快照」在断言上分不开。
 */
const MLB_SPREAD_FAVORITE_BOOK = {
  bids: [
    { price: "0.405", size: "800" },
    { price: "0.409", size: "900" }, // 末档 = 最优买
  ],
  asks: [
    { price: "0.415", size: "700" },
    { price: "0.411", size: "600" }, // 末档 = 最优卖 ⇒ mid 0.410
  ],
};
const MLB_SPREAD_UNDERDOG_BOOK = {
  bids: [
    { price: "0.625", size: "800" },
    { price: "0.629", size: "900" },
  ],
  asks: [
    { price: "0.635", size: "700" },
    { price: "0.631", size: "600" }, // mid 0.630
  ],
};
const MLB_TOTAL_OVER_BOOK = {
  bids: [
    { price: "0.355", size: "800" },
    { price: "0.359", size: "900" },
  ],
  asks: [
    { price: "0.365", size: "700" },
    { price: "0.361", size: "600" }, // mid 0.360
  ],
};
const MLB_TOTAL_UNDER_BOOK = {
  bids: [
    { price: "0.575", size: "800" },
    { price: "0.579", size: "900" },
  ],
  asks: [
    { price: "0.585", size: "700" },
    { price: "0.581", size: "600" }, // mid 0.580
  ],
};

const BOOKS_BY_TOKEN: Record<string, { bids: unknown[]; asks: unknown[] }> = {
  "1001": BTC_YES_BOOK,
  "1001-no": BTC_NO_BOOK,
  "9001": BTC_UP_BOOK,
  "9001-down": BTC_DOWN_BOOK,
  // esports game 卡两队 token（NAVI/FaZe）：读数须可区分，否则两队撞成同一个 %（票 04 复发）。
  "esp-cs2-m-a": BTC_YES_BOOK,
  "esp-cs2-m-b": BTC_NO_BOOK,
  // 足球三向的三条腿（票 04）：**三本各不相同**——落回 `GENERIC_BOOK` 的话三格全印 55¢，
  // 「Draw 那格接的是自己那条腿」就恒绿（三格同数看不出接错）。
  "spo-soccer-a-y": BTC_YES_BOOK,
  "spo-soccer-d-y": BTC_DOWN_BOOK,
  "spo-soccer-b-y": BTC_NO_BOOK,
  // MLB 行 SPREAD / TOTAL 两档的**主线**两侧（票 07）——**只给主线那两条 market**：备选线
  // （`-2.5` / `10.5`）落回 GENERIC_BOOK 即可，行上本来就印不出它们。
  "spo-mlb-sp-15-a": MLB_SPREAD_FAVORITE_BOOK,
  "spo-mlb-sp-15-b": MLB_SPREAD_UNDERDOG_BOOK,
  "spo-mlb-tt-85-a": MLB_TOTAL_OVER_BOOK,
  "spo-mlb-tt-85-b": MLB_TOTAL_UNDER_BOOK,
};

/**
 * `/trades` 夹具（`Last` 冷启动播种）。⚠️ **`timestamp` 是 10 位【秒】**——真实端就是这样，
 * 与 `/book` / WS 的 13 位毫秒**不同源**。别「修正」成毫秒：ACL 的秒→毫秒归一正是靠这份夹具验的。
 */
const UPDOWN_TRADES = [
  { asset: "9001", price: 0.709, timestamp: 1784217425, side: "BUY", size: 20 },
  { asset: "9001-down", price: 0.291, timestamp: 1784217424, side: "BUY", size: 20 },
];

// ── politics root-universe 面（BFF `/api/prediction/v1/politics`，ADR-0077 D3）+ iran union 面（D1）────

/**
 * politics 默认夹具（root-universe 代表）：**别名档** us-presidential-election（label "US Election"）+ 桶重叠
 * （usel 事件同挂 trump）+ **孤儿**（只挂父 `politics`、无任何 curated child tag → 只计入 All、不落任何子档，
 * 验「无 Other 桶、Σ子档 ≤ All」）。全 binary Yes/No、按 volume24hr 降序。
 */
export const POLITICS_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "pol-usel",
    slug: "presidential-election-winner-2028",
    title: "Presidential Election Winner 2028?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    // 别名档 slug + 桶重叠（落 us-presidential-election / trump 两桶）。
    tags: tags("us-presidential-election", "trump"),
    markets: [yesNoMarket("pol-usel-m", null, "9001", "0.30")],
  },
  {
    id: "pol-midterms",
    slug: "democrats-win-2026-midterms",
    title: "Democrats win the 2026 Midterms?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    tags: tags("midterms"),
    markets: [yesNoMarket("pol-midterms-m", null, "9101", "0.44")],
  },
  {
    id: "pol-orphan",
    slug: "politics-wildcard-2026",
    title: "Wildcard political shock in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 10_000_000,
    volume24hr: 1_000_000,
    liquidity: 200_000,
    negRisk: false,
    // 孤儿：无任何 curated 子档 tag（父宇宙里的 orphan，只落 All）。
    tags: tags("senate-generic"),
    markets: [yesNoMarket("pol-orphan-m", null, "9201", "0.10")],
  },
];

/**
 * iran 默认夹具（union 代表，ADR-0077 D1）：**别名档** diplomacy-ceasefire（label "Iran Ceasefire"）+ **借自
 * geopolitics 的 oil 档** + 桶重叠。union 面无「孤儿」概念（工作集 = 这批子 tag 并集，每 event 必挂 ≥1 档）。
 */
export const IRAN_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "iran-ceasefire",
    slug: "iran-ceasefire-holds-2026",
    title: "Iran ceasefire holds through 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    // 别名档 slug + 桶重叠（落 diplomacy-ceasefire / nuclear 两桶）。
    tags: tags("diplomacy-ceasefire", "nuclear"),
    markets: [yesNoMarket("iran-ceasefire-m", null, "9301", "0.55")],
  },
  {
    id: "iran-oil",
    slug: "oil-above-100-2026",
    title: "Oil above $100 in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    // 借自 geopolitics 的 oil 档（union 策展拉进 iran 面）。
    tags: tags("oil"),
    markets: [yesNoMarket("iran-oil-m", null, "9401", "0.33")],
  },
];

/**
 * geopolitics 默认夹具（root-universe 代表，ADR-0077 D3）：桶重叠（ukraine 事件同挂 oil、gaza 事件同挂 israel）
 * + **孤儿**（只挂父宇宙里的 `sanctions`、无任何 curated child tag → 只计入 All、不落任何子档，验「无 Other 桶、
 * Σ子档 ≠ All」）。全 binary Yes/No、按 volume24hr 降序。
 */
export const GEOPOLITICS_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "geo-ukraine",
    slug: "ukraine-ceasefire-holds-2026",
    title: "Ukraine ceasefire holds through 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 30_000_000,
    volume24hr: 3_000_000,
    liquidity: 500_000,
    negRisk: false,
    // 桶重叠：同一 event 落 ukraine / oil 两桶。
    tags: tags("ukraine", "oil"),
    markets: [yesNoMarket("geo-ukraine-m", null, "9001", "0.40")],
  },
  {
    id: "geo-gaza",
    slug: "lasting-gaza-truce-2026",
    title: "Lasting Gaza truce in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 20_000_000,
    volume24hr: 2_000_000,
    liquidity: 400_000,
    negRisk: false,
    // 桶重叠：落 gaza / israel 两桶。
    tags: tags("gaza", "israel"),
    markets: [yesNoMarket("geo-gaza-m", null, "9101", "0.35")],
  },
  {
    id: "geo-orphan",
    slug: "global-sanctions-shakeup-2026",
    title: "Major sanctions shakeup in 2026?",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    volume: 10_000_000,
    volume24hr: 1_000_000,
    liquidity: 200_000,
    negRisk: false,
    // 孤儿：无任何 curated 子档 tag（父宇宙里的 orphan，只落 All）。
    tags: tags("sanctions"),
    markets: [yesNoMarket("geo-orphan-m", null, "9201", "0.12")],
  },
];

// ── sports/esports 降维 facet 面（BFF `/api/prediction/v1/{esports,sports}`，ADR-0078）─────────────────
// 侧栏 = Live 谓词档（isLiveGame）+ 游戏/联赛 tag 档；网格 = moneyline game 卡（+ futures multi 卡）。

/**
 * esports 默认夹具：1 live CS2 game + 1 非-live LoL game + 1 僵尸 Dota 2（live=true 但 endDate 已过 ⇒ 不 live）。
 * ⇒ facets：all=3、live=1（仅 CS2）、counter-strike-2=1、league-of-legends=1、dota-2=1。
 */
export const ESPORTS_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "esp-cs2-live",
    slug: "cs2-navi-vs-faze",
    title: "CS2: NAVI vs FaZe",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z", // 未过期
    startTime: "2020-01-01T00:00:00Z", // 已开赛
    live: true,
    ended: false,
    volume: 5_000_000,
    volume24hr: 500_000,
    liquidity: 100_000,
    negRisk: false,
    tags: tags("counter-strike-2", "games", "esports", "sports"),
    // 进行中 + 电竞三段式比分 + `n/m` 赛程进度 ⇒ 卡上出队标 / 比分列 / `GAME 2`（票 03 的满配形态）
    // 队色也是满配的一部分（票 04）：这对实测色差 0.250 远在撞色阈值之上 ⇒ 两侧各留自己的色
    teams: gameTeams(["NAVI", null, "#107040"], ["FaZe", null, "#3e7fe0"]),
    score: "000-000|1-0|Bo3",
    period: "2/3",
    markets: [gameMarket("esp-cs2-m", "NAVI", "0.62", "FaZe", "0.38")],
  },
  {
    id: "esp-lol-pre",
    slug: "lol-t1-vs-geng",
    title: "LoL: T1 vs Gen.G",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    startTime: "2099-01-01T00:00:00Z", // 尚未开赛（非 live）
    live: false,
    ended: false,
    volume: 3_000_000,
    volume24hr: 300_000,
    liquidity: 80_000,
    negRisk: false,
    tags: tags("league-of-legends", "games", "esports", "sports"),
    // 未开赛却带着比分串（上游实测会这样）⇒ 卡上比分列**整列不渲**，footer 回开赛时间
    teams: gameTeams(["T1", null], ["Gen.G", null]),
    score: "000-000|0-0|Bo3",
    period: "1/3",
    markets: [gameMarket("esp-lol-m", "T1", "0.55", "Gen.G", "0.45")],
  },
  {
    id: "esp-dota-zombie",
    slug: "dota-og-vs-liquid",
    title: "Dota 2: OG vs Liquid",
    image: null,
    icon: null,
    endDate: "2020-06-01T00:00:00Z", // 已过期（僵尸：live=true 但 endDate 在过去）
    startTime: "2020-05-01T00:00:00Z",
    live: true,
    ended: false,
    volume: 1_000_000,
    volume24hr: 100_000,
    liquidity: 50_000,
    negRisk: false,
    tags: tags("dota-2", "games", "esports", "sports"),
    markets: [gameMarket("esp-dota-m", "OG", "0.50", "Liquid", "0.50")],
  },
];

/**
 * sports 默认夹具：1 live MLB game + 1 非-live tennis game + 1 World Cup futures（multi，无 games tag）。
 * ⇒ facets：all=3、live=1（MLB）、mlb=1、tennis=1、world-cup=1。验 game 卡 + futures multi 卡共存。
 */
export const SPORTS_SURFACE_EVENTS: readonly Record<string, unknown>[] = [
  {
    id: "spo-mlb-live",
    slug: "mlb-sox-vs-jays",
    title: "White Sox vs Blue Jays",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    startTime: "2020-01-01T00:00:00Z",
    live: true,
    ended: false,
    volume: 4_000_000,
    volume24hr: 400_000,
    liquidity: 90_000,
    negRisk: false,
    tags: tags("mlb", "games", "sports", "baseball"),
    // mlb 实测形态：比分是单段 `a-b`（解得出）、`period` 不是 `n/m`（解不出）⇒ 有比分列、无 `GAME n`
    // 战绩逐队不同（一队真战绩、一队全零占位）：行式卡只印前者，占位那队整格不印
    teams: gameTeams(["White Sox", null, undefined, "61-53"], ["Blue Jays", null]),
    score: "3-2",
    period: "Top 1st",
    // 三档齐全：SPREAD / TOTAL 各挂两条候选，主线 = `competitive` 最高那条（⚠️ **不是数组首条**——
    // 数组首条是 comp 较低的那条，这条排布正是「主线选取真的跑了」的端到端闸）。
    markets: [
      gameMarket("spo-mlb-m", "White Sox", "0.52", "Blue Jays", "0.48"),
      lineMarket("spo-mlb-sp-25", "spreads", -2.5, 0.91, [
        ["White Sox", "0.31"],
        ["Blue Jays", "0.69"],
      ]),
      lineMarket("spo-mlb-sp-15", "spreads", -1.5, 0.99, [
        ["White Sox", "0.44"],
        ["Blue Jays", "0.56"],
      ]),
      lineMarket("spo-mlb-tt-105", "totals", 10.5, 0.93, [
        ["Over", "0.38"],
        ["Under", "0.62"],
      ]),
      lineMarket("spo-mlb-tt-85", "totals", 8.5, 0.98, [
        ["Over", "0.47"],
        ["Under", "0.53"],
      ]),
    ],
  },
  {
    id: "spo-tennis-done",
    slug: "atp-alcaraz-vs-sinner",
    title: "Alcaraz vs Sinner",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    startTime: "2099-01-01T00:00:00Z",
    live: false,
    ended: false,
    volume: 2_000_000,
    volume24hr: 200_000,
    liquidity: 60_000,
    negRisk: false,
    tags: tags("tennis", "games", "sports"),
    // 网球实测形态：`alias` 是展示短名（卡上印它而非全名）、逗号分列的比分**不在白名单**
    teams: gameTeams(["Alcaraz", "C. Alcaraz"], ["Sinner", null]),
    score: "6-2, 5-7, 0-4",
    period: "S3",
    markets: [gameMarket("spo-tennis-m", "Alcaraz", "0.60", "Sinner", "0.40")],
  },
  {
    id: "spo-wc-futures",
    slug: "world-cup-winner",
    title: "World Cup Winner",
    image: null,
    icon: null,
    endDate: "2099-01-01T00:00:00Z",
    live: false,
    ended: false,
    volume: 15_000_000,
    volume24hr: 1_000_000,
    liquidity: 500_000,
    negRisk: true,
    // futures（outright）：无 games tag ⇒ 不是 game 卡；multi 腿 ⇒ multi 卡。
    tags: tags("world-cup", "sports"),
    markets: [
      yesNoMarket("spo-wc-arg", "Argentina", "9001", "0.28"),
      yesNoMarket("spo-wc-fra", "France", "9002", "0.22"),
    ],
  },
];

/**
 * **足球三向盘**（票 04）——上游把三向写成**三条 Yes/No 腿**（`sportsMarketType: "moneyline"`），腿名在
 * `groupItemTitle`：两条逐字等于 `teams[].name`、一条是 `Draw (A vs. B)`。形态照 2026-08-06 实测的
 * `j2100-iwa-ven-2026-03-08` 抄。
 *
 * ⚠️ **单列一条、不并进 `SPORTS_SURFACE_EVENTS`**：并进去会把既有旅程里的侧栏计数 / 行数 / 列宽取样数
 * 全打乱（那些断言守的是别的东西）。要它的 spec 自己经 `surfaces` 注入。
 *
 * 联赛 tag 取 `ucl`（sports 面的成员——裸 `soccer` 大类被 registry 明文排除）。
 */
export const SOCCER_PARENT_EVENT: Record<string, unknown> = {
  id: "spo-soccer-threeway",
  slug: "ucl-iwaki-vs-kofu",
  title: "Iwaki FC vs Ventforet Kōfu",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  startTime: "2099-01-01T00:00:00Z",
  live: false,
  ended: false,
  volume: 1_500_000,
  volume24hr: 150_000,
  liquidity: 40_000,
  negRisk: false,
  tags: tags("ucl", "games", "sports", "soccer"),
  // 足球实测 32/36 队没有 `alias` ⇒ 两队都不给，展示名回落队名（⛔ 绝不回落腿的 label `"Yes"`）
  teams: gameTeams(["Iwaki FC", null], ["Ventforet Kōfu", null]),
  markets: [
    // 上游次序 = 队 A / Draw / 队 B（Draw 夹在中间）——投影按 `teams[]` 定序，与这里的次序无关
    threeWayLeg("spo-soccer-a", "Iwaki FC", "0.505"),
    threeWayLeg("spo-soccer-d", "Draw (Iwaki FC vs. Ventforet Kōfu)", "0.2405"),
    threeWayLeg("spo-soccer-b", "Ventforet Kōfu", "0.2545"),
  ],
};

/**
 * 那场足球的**兄弟 event**（`-more-markets`）——SPREAD / TOTAL 两档的真实住处（票 06）。
 *
 * 🔴 **它是本仓「两条取数路径」差异的唯一来源**：浏览面的 BFF 已经把这两档并进主行下发，而详情页
 * 走的是壳直连 gamma 的 `/events?slug=`，**只有再补一发 `parent_event_id` 才拿得到**（票 13）。
 * 夹具因此必须把这两档单列在这里、⛔ 不许直接写进主行的 `markets` —— 写进去的话，「行卡上点得到的
 * 那一格在详情页里找不到」这个真实缺陷在 e2e 里就**根本复现不出来**。
 *
 * 足球的 SPREAD / TOTAL 仍是队名 / Over-Under 两侧（实测）⇒ 三向只换 ML 那一列。
 */
export const SOCCER_MORE_MARKETS_EVENT: Record<string, unknown> = {
  id: "spo-soccer-more",
  slug: "ucl-iwaki-vs-kofu-more-markets",
  title: "Iwaki FC vs Ventforet Kōfu - More Markets",
  endDate: "2099-01-01T00:00:00Z",
  startTime: "2099-01-01T00:00:00Z",
  volume: 90_000,
  volume24hr: 9_000,
  liquidity: 4_000,
  // 归组的 join key = gamma 原生 `parentEventId`（数字），指向主行 id
  parentEventId: "spo-soccer-threeway",
  tags: tags("ucl", "games", "sports", "soccer"),
  teams: gameTeams(["Iwaki FC", null], ["Ventforet Kōfu", null]),
  markets: [
    lineMarket("spo-soccer-sp", "spreads", -1.5, 0.98, [
      ["Iwaki FC", "0.44"],
      ["Ventforet Kōfu", "0.56"],
    ]),
    lineMarket("spo-soccer-tt", "totals", 2.5, 0.99, [
      ["Over", "0.59"],
      ["Under", "0.41"],
    ]),
  ],
};

/**
 * **浏览面**（BFF）看到的那一行 = 主行 + 兄弟那两档已经并好 —— 真 BFF 在 `loadWorkingSet` 里做完归组
 * 才下发，而本 mock 直接回夹具 DTO ⇒ 这份「归组后」的形状由夹具承担。
 *
 * ⚠️ **不是另一场比赛**：与 `SOCCER_PARENT_EVENT` 同 id 同 slug 同 markets id，差别只有那两档在不在。
 */
export const SOCCER_THREE_WAY_EVENT: Record<string, unknown> = {
  ...SOCCER_PARENT_EVENT,
  markets: [
    ...(SOCCER_PARENT_EVENT["markets"] as readonly Record<string, unknown>[]),
    ...(SOCCER_MORE_MARKETS_EVENT["markets"] as readonly Record<string, unknown>[]),
  ],
};

/**
 * **混合网格里的一条 game 事件**（PRD #54 A2）：sports/esports 两个面换成行式卡之后，「game 事件仍渲
 * 186 定高方卡」这条只在**其余面的混合网格**上成立 ⇒ 方卡的两道布局闸（不溢出 / 四 kind 等高）也只能
 * 挂在这儿。`volume24hr` 最低 ⇒ 排在头条与 BTC 之后，既有的次序契约不动。
 */
export const TRENDING_GAME_EVENT: Record<string, unknown> = {
  id: "evt-trending-game",
  slug: "nba-lakers-vs-celtics",
  title: "Lakers vs Celtics",
  image: null,
  icon: null,
  endDate: "2099-01-01T00:00:00Z",
  startTime: "2020-01-01T00:00:00Z",
  live: true,
  ended: false,
  volume: 2_000_000,
  volume24hr: 200_000,
  liquidity: 60_000,
  negRisk: false,
  tags: tags("nba", "games", "sports"),
  teams: gameTeams(["Lakers", null, "#552583", "40-30"], ["Celtics", null, "#007A33"]),
  score: "88-91",
  period: "Q4",
  markets: [gameMarket("evt-trending-game-m", "Lakers", "0.45", "Celtics", "0.55")],
};

// ── 面注册表（夹具侧）───────────────────────────────────────────────────────────────────────

/**
 * mock 认的面 = registry 的 9 个纯浏览面 + 两个 bespoke（crypto/weather 在 worker 里也是各自 handler）。
 * **面的清单不在这里定义**，只从 `PREDICTION_SURFACE_REGISTRY` 派生——registry 加一面，e2e 自动跟上。
 */
export type MockSurfaceKey = SurfaceKey | "crypto" | "weather";

/**
 * 各面的默认夹具。**故意不写全 9 个 key**：没有专属夹具的面（finance/economics）落空集即可——
 * 面照样可达、网格走空态，需要时 spec 经 `surfaces` 注入。
 * （旧实现根本没给这两面注册路由 ⇒ 一旦有 spec 走过去就是打真 gamma，靠密闭网才拦得住。）
 */
const SURFACE_FIXTURES: Partial<Record<MockSurfaceKey, readonly Record<string, unknown>[]>> = {
  crypto: CRYPTO_SURFACE_EVENTS,
  weather: WEATHER_SURFACE_EVENTS,
  tech: TECH_SURFACE_EVENTS,
  culture: CULTURE_SURFACE_EVENTS,
  politics: POLITICS_SURFACE_EVENTS,
  iran: IRAN_SURFACE_EVENTS,
  geopolitics: GEOPOLITICS_SURFACE_EVENTS,
  esports: ESPORTS_SURFACE_EVENTS,
  sports: SPORTS_SURFACE_EVENTS,
};

/** 路径段是否为 mock 认的面（bespoke 两个 + registry 校验）。 */
function isMockSurfaceKey(value: string): value is MockSurfaceKey {
  return value === "crypto" || value === "weather" || isSurfaceKey(value);
}

export interface PredictionMockOverrides {
  /** 覆盖 trending / slug 查询返回的 event 列表。 */
  readonly events?: readonly Record<string, unknown>[];
  /** 覆盖 prices-history 返回体。 */
  readonly priceHistory?: unknown;
  /** 让 prices-history 全线 500——验「图挂了横幅照常渲染、首屏不塌」。 */
  readonly failPriceHistory?: boolean;
  /** 让 `/book` 全线 500——验盘口错误态 + 重试。 */
  readonly failBook?: boolean;
  /**
   * 让 `/book` 全线 **404**（真实端对已终结 token 的响应）——验**终结态**。
   * 与 `failBook` 是**两件不同的事**：404 = 盘口已不存在（不给 Retry），500 = 取数失败（给 Retry）。
   */
  readonly settledBook?: boolean;
  /**
   * 按面覆盖夹具事件集——key = `PREDICTION_SURFACE_REGISTRY` 的 9 个面 + bespoke `crypto`/`weather`。
   *
   *   test.use({ predictionMock: { surfaces: { esports: [...] } } })
   *
   * 🔴 **刻意不做 per-face 字段**：旧接口 `techEvents`/`failTechSurface`/… 逐面各两个，20 个字段里
   * **10 个从没被任何 spec 用过**——建了用不上的可配置性（YAGNI），且新增一面就要再加两个。
   * 收成一个映射后：任何面（含 registry 里新增的）**免费可达**，死字段面消失。
   * 省略某面 = 用该面默认夹具；registry 里没有专属夹具的面（finance/economics）= 空集（面可达、网格空态）。
   */
  readonly surfaces?: Partial<Record<MockSurfaceKey, readonly Record<string, unknown>[]>>;
  /** 让这些面的 BFF 全线 502——验 surface 错误态。 */
  readonly failSurfaces?: readonly MockSurfaceKey[];
  /** 让这些面的 events 首次成功、后续请求 502——验后台轮询失败时保留已有卡片。 */
  readonly failSurfaceRefreshes?: readonly MockSurfaceKey[];
  /**
   * 让这些面的 BFF **慢 1.5s** 才回——加载骨架本来只有一两帧，拉长到能被断言的量级（同
   * `slowEventSlugs` 之于切窗那半拍）。
   */
  readonly slowSurfaces?: readonly MockSurfaceKey[];
  /**
   * updown 窗口态（票 05/06）——驱动 Price to Beat 与生命周期四态。
   * 省略 = `live`（起始价已落地、未结算）。
   */
  readonly cryptoWindowPhase?: "pending" | "live" | "awaiting" | "settled";
  /** 让 crypto-price 代理全线 502——验「降级是一等公民」：图仍在、beat 显 `—`、下单可用。 */
  readonly failCryptoPrice?: boolean;
  /** 让 `/updown/windows` 全线 502——验「这一行安静地不出现，页面其余部分完整」（票 03）。 */
  readonly failSeriesWindows?: boolean;
  /** 让 `/comments` 全线 502——验**失败态 ≠ 空态**（票 14 T9，这是本端点唯一一条 e2e）。 */
  readonly failComments?: boolean;
  /**
   * 让这些 slug 的 `/events?slug=` **慢 1.5s** 才回——切窗那「半拍」才有可观测的宽度
   * （Addendum 12）。
   *
   * 🔴 **没有这个 seam，「切窗不闪 spinner」那条会绿着什么都没测**：夹具默认瞬回，
   * 而 placeholder 期本来就只有一两帧。这一档把它拉长到能被断言的量级，同时也是「用户点得比
   * 网络快」这个真实场景（预取没来得及打热）的唯一复现方式。
   */
  readonly slowEventSlugs?: readonly string[];
  /** event-scoped Activity `/trades?eventId=…` 夹具；offset/limit 仍由 mock 按真接口分页。 */
  readonly eventTrades?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  /** 让指定 event 的 Activity REST 返回 502，用于证明失败态不被渲染为空态。 */
  readonly failEventTradeEventIds?: readonly string[];
  /**
   * 链上事实（Polygon 只读 RPC + relayer `/deployed`）——驱动**门的四态**与票据余额。
   * 省略 = 可交易基线（已部署 + 授权齐全 + 1000 pUSD）。见 `polymarketChain.ts`。
   */
  readonly chain?: PolymarketChainState;
  /**
   * 账户面外部依赖（Data API 持仓/活动 + bridge 充值）——服务 `/prediction/mine` 与
   * 充值弹窗。省略 = 干净账户（无持仓/无活动/无在途充值腿）。见 `polymarketAccount.ts`。
   */
  readonly account?: PolymarketAccountOverrides;
  /**
   * CLOB 签名写路径（creds 派生 / 下单 / 挂单 / 撤单）。省略 = 下单被接受、无挂单。
   * 见 `polymarketClobWrite.ts`。
   */
  readonly clobWrite?: PolymarketClobWriteOverrides;
}

/** 各态的 `crypto-price` 响应——**照实测字段逐字**（含 `incomplete`）。 */
const CRYPTO_WINDOW_BODIES = {
  // 未开始：起始价为 null。🔴 这是合法状态，不是错误。
  pending: { openPrice: null, closePrice: null, completed: false, incomplete: true },
  live: { openPrice: UPDOWN_OPEN_PRICE, closePrice: null, completed: false, incomplete: true },
  /**
   * 已到期未结算：**服务端表示与直播态完全一样**（findings/02 §B 实测两态不可区分）——
   * 区分只能靠窗口终点是否已过。故本档与 `live` 同 body，由夹具的 `endDate` 决定态：
   * 用例须配一个**已过期**的 updown event（见 `AWAITING_UPDOWN_EVENT`）。
   */
  awaiting: { openPrice: UPDOWN_OPEN_PRICE, closePrice: null, completed: false, incomplete: true },
  settled: {
    openPrice: UPDOWN_OPEN_PRICE,
    closePrice: 65900.45271609367,
    completed: true,
    incomplete: false,
  },
} as const;

export async function installPredictionMock(
  page: Page,
  overrides: PredictionMockOverrides = {},
): Promise<PolymarketChainHandle> {
  // 链上 mock 先装（Polygon RPC 与下面这些 HTTP 面互不重叠，顺序无关；放前面是为了让
  // 「一个入口装齐 prediction 的全部外部面」这件事在读代码时一眼可见）。
  const chain = await installPolymarketChainMock(page, overrides.chain ?? {});
  await installPolymarketAccountMock(page, overrides.account ?? {});
  await installPolymarketClobWriteMock(page, overrides.clobWrite ?? {});

  const events = overrides.events ?? DEFAULT_TRENDING_EVENTS;
  const priceHistory = overrides.priceHistory ?? DEFAULT_PRICE_HISTORY;
  const successfulSurfaceEventRequests = new Set<MockSurfaceKey>();

  // ── Gamma /events：详情页按 slug 查单个 event（浏览面已全部经 BFF，ADR-0085 D3）──
  //
  // ⚠️ 曾有一条 `tag_slug` 分类过滤分支，随 ADR-0085 D3 删：Trending 的 `tagSlug` 参已拔掉，
  // 分类过滤走各面自己的 BFF 端点 ⇒ 那条分支在 e2e 里永远不会被打中，留着只会骗下一个人。
  await page.route(GAMMA_EVENTS, async (route) => {
    const slug = new URL(route.request().url()).searchParams.get("slug");
    // 指定的 slug 慢回（见 `slowEventSlugs`）——切窗半拍才有可断言的宽度。
    if (slug !== null && (overrides.slowEventSlugs ?? []).includes(slug)) {
      await delay(SLOW_EVENT_DELAY_MS);
    }
    await route.fulfill({ json: slug ? events.filter((e) => e["slug"] === slug) : events });
  });

  // ── Gamma /events/keyset：**详情页**足球行的跨 event 归组那一发（票 13）──
  //
  // 供货**就是同一份 `events` 夹具**（按 `parentEventId` 过滤），⛔ 不另开一个 `siblings` 覆盖项：
  // 兄弟 event 与主行在上游本来就是同一批行，夹具分家就会出现「详情页看得到、按 slug 又查不到」的
  // 不可能形态。⚠️ 参名一个字母都不许改（驼峰会被上游**静默忽略**，findings/g9 §2）。
  //
  // 浏览面那条路径的第二发**打不到这里**：它在 BFF 里发，而 e2e 的 BFF 是 `/api/prediction/v1/*` 那条
  // 路由回夹具 DTO ⇒ 归组后的形状由夹具自己承担（见 `SOCCER_THREE_WAY_EVENT`）。
  await page.route(GAMMA_EVENTS_KEYSET, async (route) => {
    const parentIds = new URL(route.request().url()).searchParams.getAll("parent_event_id");
    const children = events.filter((e) => parentIds.includes(String(e["parentEventId"] ?? "")));
    await route.fulfill({ json: { events: children, next_cursor: null } });
  });

  // ── 自家 BFF `/api/prediction/v1/*`：一条路由认全部面，按路径段分派（镜像 apps/server 的 predictionRoutes）──
  //
  // crypto/weather 是 bespoke（各自投影：crypto 带 type 第二维 + live collapse；weather 无 type 维），
  // 其余 key 过 registry 校验后走通用 `projectSurface`。**分桶一律用内核真投影**（见 `surfaceResponse`）。
  await page.route(API_PREDICTION, async (route) => {
    const url = new URL(route.request().url());
    // `/api/prediction/v1/<key>` 的 key 段（`crypto-price` 等非面端点在下面各自路由里认领）。
    // ⚠️ 只取**第一段** ⇒ 拆出来的 `crypto/events` / `crypto/counts`（ADR-0084 D4）也落这里：夹具回的
    // 合并体是两个端点响应的**超集**（`facets` + `events`/`total`/`hasMore`），各自的 fetcher 取自己那半。
    const key = url.pathname.split("/api/prediction/v1/")[1]?.split("/")[0] ?? "";
    // Trending 落地页（ADR-0085 D3）：**不是 facet 面**（不在 registry、无侧栏无计数）⇒ 单独一支，
    // 返回体只有 `events`。夹具直接回原始 DTO——真 BFF 会先过 `shapeEventDto`，而线格式是
    // `GammaEventDto` 的结构子集，客户端 `mapGammaEvent` 复原路径逐字相同。
    if (key === "trending") {
      await route.fulfill({ json: { events, hotTopics: hotTopicsWire(events) } });
      return;
    }
    if (key === "search") {
      const query = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
      const sort = url.searchParams.get("sort") ?? "trend";
      const status = url.searchParams.get("status") ?? "active";
      const matchingEvents = events.filter((event) => {
        const isResolved = event["closed"] === true;
        if (status === "resolved" && !isResolved) return false;
        if (status === "active" && isResolved) return false;
        if (query === "") return true;
        const searchable = [event["title"], event["slug"], event["tags"]]
          .map((value) => (typeof value === "string" ? value : JSON.stringify(value ?? "")))
          .join(" ")
          .toLowerCase();
        return searchable.includes(query);
      });
      const sortedEvents = [...matchingEvents].sort((left, right) => {
        if (sort === "end") {
          return (
            Date.parse(String(left["endDate"] ?? "")) - Date.parse(String(right["endDate"] ?? ""))
          );
        }
        if (sort === "new") {
          const byNew = Number(right["new"] === true) - Number(left["new"] === true);
          if (byNew !== 0) return byNew;
          return (
            Date.parse(String(right["createdAt"] ?? "")) -
            Date.parse(String(left["createdAt"] ?? ""))
          );
        }
        if (sort === "liq") return Number(right["liquidity"] ?? 0) - Number(left["liquidity"] ?? 0);
        if (sort === "vol") return Number(right["volume"] ?? 0) - Number(left["volume"] ?? 0);
        return Number(right["volume24hr"] ?? 0) - Number(left["volume24hr"] ?? 0);
      });
      await route.fulfill({
        json: { events: sortedEvents, total: sortedEvents.length, hasMore: false },
      });
      return;
    }
    if (!isMockSurfaceKey(key)) {
      // 非面端点（crypto-price…）交给后注册的具体路由——Playwright 按注册倒序匹配，fallback 即放行给它们。
      await route.fallback();
      return;
    }

    if (overrides.failSurfaces?.includes(key)) {
      await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
      return;
    }

    const isEventsRequest = url.pathname.endsWith("/events");
    if (
      isEventsRequest &&
      overrides.failSurfaceRefreshes?.includes(key) &&
      successfulSurfaceEventRequests.has(key)
    ) {
      await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
      return;
    }
    if (isEventsRequest) successfulSurfaceEventRequests.add(key);

    // ⚠️ 慢回**不只限 `/events`**（与上面那条计数刻意不同）：真的上游慢时侧栏计数一样慢，
    // 骨架期的侧栏该是什么样就该被看见。
    if (overrides.slowSurfaces?.includes(key)) {
      await delay(SLOW_EVENT_DELAY_MS);
    }

    const dtos = overrides.surfaces?.[key] ?? SURFACE_FIXTURES[key] ?? [];
    const facet = url.searchParams.get("facet") ?? undefined;
    const offset = Number(url.searchParams.get("offset") ?? "0") || 0;
    // e2e 的 now = 真实时钟（夹具的 live/僵尸窗口都用远期/过期日期造，不依赖冻结时间）。
    const now = new Date();

    if (key === "crypto") {
      const type = url.searchParams.get("type") ?? undefined;
      await route.fulfill({
        json: surfaceResponse(
          dtos,
          (events) =>
            projectCryptoSurface(events, {
              ...(facet !== undefined ? { facet } : {}),
              ...(type !== undefined ? { type } : {}),
            }),
          // 真 BFF 在投影前跑 `selectLiveMarkets`（剔僵尸 + 滚动 collapse）——夹具也必须过它，
          // 否则「已结束窗口」这类夹具在 e2e 里的命运与线上不同。
          { offset, now, select: selectLiveMarkets },
        ),
      });
      return;
    }

    if (key === "weather") {
      // `/weather/events` = **全量端点**（票 15）：整份工作集、不过滤不翻页不带计数——过滤与侧栏计数
      // 都由壳侧本地投影算。这里必须与真 BFF 同形，否则 e2e 只证明「壳没白屏」、证不了它本地算得对。
      if (url.pathname.endsWith("/weather/events")) {
        await route.fulfill({ json: { events: dtos, total: dtos.length } });
        return;
      }
      // 旧合并端点（保留待退役）。
      await route.fulfill({
        json: surfaceResponse(
          dtos,
          (events) => projectWeatherSurface(events, { ...(facet !== undefined ? { facet } : {}) }),
          { offset, now },
        ),
      });
      return;
    }

    await route.fulfill({
      json: surfaceResponse(dtos, (events, at) => projectSurface(key, events, facet, at), {
        offset,
        now,
      }),
    });
  });

  // ── CLOB /prices-history（单条 GET）──
  await page.route(CLOB_PRICES_HISTORY, async (route) => {
    if (overrides.failPriceHistory) {
      await route.fulfill({ status: 500, json: { error: "boom" } });
      return;
    }
    await route.fulfill({ json: priceHistory as object });
  });

  // ── CLOB /batch-prices-history（POST 批量）：头条组图 + 详情图数据源 ──
  // 响应形状 = `{ history: { <clobTokenId>: PricePoint[] } }`（`mapBatchPriceHistory` 逐腿归一）。
  // 从请求体 `{markets}` 读要取的 token，每腿回同一段 DEFAULT 曲线（图有数据即渲，不静默 null）。
  const batchPoints =
    (priceHistory as { history?: unknown })?.history ?? DEFAULT_PRICE_HISTORY.history;
  await page.route(CLOB_BATCH_PRICES_HISTORY, async (route) => {
    if (overrides.failPriceHistory) {
      // failPriceHistory 须**同时**打挂批量端点——否则「图挂了→横幅照常」测试会因批量仍回数据而假红。
      await route.fulfill({ status: 500, json: { error: "boom" } });
      return;
    }
    let markets: string[] = [];
    const body = route.request().postDataJSON() as { markets?: unknown } | null;
    if (Array.isArray(body?.markets)) {
      markets = body.markets.filter((m): m is string => typeof m === "string");
    }
    const history = Object.fromEntries(markets.map((tokenId) => [tokenId, batchPoints]));
    await route.fulfill({ json: { history } });
  });

  // ── CLOB /book：盘口首帧 ──
  // ⚠️ `/book` 顺带回的 `tick_size` **不能替代** `/tick-size`（票据的 `useTickSize` 照发独立请求，
  //    见本文件头 `CLOB_TICK_SIZE`）。此处两者取同值只为自洽，不是「省一次请求」。
  await page.route(CLOB_BOOK, async (route) => {
    if (overrides.settledBook) {
      // 逐字照真实端的 404 响应体（FINDINGS §E 阶段二）。
      await route.fulfill({
        status: 404,
        json: { error: "No orderbook exists for the requested token id" },
      });
      return;
    }
    if (overrides.failBook) {
      await route.fulfill({ status: 500, json: { error: "boom" } });
      return;
    }
    const tokenId = new URL(route.request().url()).searchParams.get("token_id") ?? "";
    const book = BOOKS_BY_TOKEN[tokenId] ?? GENERIC_BOOK;
    await route.fulfill({
      json: {
        asset_id: tokenId,
        // WS mock 那些 book 帧不带 timestamp（⇒ 归一成 "0"）⇒ REST 这帧恒较新、不会被竞态守卫丢弃。
        timestamp: "1784217422077",
        hash: "e2e-hash",
        tick_size: "0.001",
        last_trade_price: "0.620", // 方向不可知 ⇒ 读端刻意不消费它（Addendum 5 H-5）
        ...book,
      },
    });
  });

  // ── Gamma /markets?clob_token_ids=：挂单行富化（缺它整行降级为占位，不丢单）──
  await page.route(GAMMA_MARKETS_BY_TOKEN, async (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("clob_token_ids") ?? "")
      .split(",")
      .filter(Boolean);
    await route.fulfill({
      json: ids.map((id) => ({
        clobTokenIds: JSON.stringify([id]),
        question: "Will BTC hit $100k?",
        groupItemTitle: "Yes",
        icon: "",
        image: "",
        events: [{ title: "Will BTC hit $100k?" }],
      })),
    });
  });

  // ── CLOB /tick-size：票据的下单价网格（与 /book 顺带的 tick 同值，保持自洽）──
  await page.route(CLOB_TICK_SIZE, async (route) => {
    await route.fulfill({ json: { minimum_tick_size: 0.001 } });
  });

  // ── relayer /deployed：门的 deploy 判据。默认已部署（与链上 mock 的可交易基线一致）──
  await page.route(RELAYER_DEPLOYED, async (route) => {
    await route.fulfill({ json: { deployed: overrides.chain?.walletDeployed ?? true } });
  });

  // ── Data API /trades：market=… 给 Last 冷启动；eventId=… 给 Activity all-participant 分页 ──
  await page.route(DATA_API_TRADES, async (route) => {
    const url = new URL(route.request().url());
    const eventId = url.searchParams.get("eventId");
    if (eventId !== null) {
      if ((overrides.failEventTradeEventIds ?? []).includes(eventId)) {
        await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
        return;
      }
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 10);
      const rows = overrides.eventTrades?.[eventId] ?? [];
      await route.fulfill({ json: rows.slice(offset, offset + limit) });
      return;
    }
    await route.fulfill({ json: UPDOWN_TRADES });
  });

  // ── 自家代理 `/api/prediction/v1/crypto-price`：Price to Beat + 四态判据 ──
  await page.route(API_CRYPTO_PRICE, async (route) => {
    if (overrides.failCryptoPrice) {
      await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
      return;
    }
    await route.fulfill({ json: CRYPTO_WINDOW_BODIES[overrides.cryptoWindowPhase ?? "live"] });
  });

  // ── 自家 BFF `/api/prediction/v1/comments`：详情页 Discussion 的评论流（票 12/14）──
  //
  // 默认**空流**（`200 + 空信封`）：确定性层的所有详情页 spec 都会打到这一发，兜住它才不撞
  // deny-by-default 网。`failComments` 换成 502——「空」与「错」在壳上必须长得不一样，
  // 那正是本端点唯一一条 e2e（T9）要判的事。
  await page.route(API_COMMENTS, async (route) => {
    if (overrides.failComments) {
      await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
      return;
    }
    await route.fulfill({ json: { comments: [], rootCount: 0, hasMore: false } });
  });

  // ── 自家 BFF `/api/prediction/v1/updown/windows`：Instance strip 的兄弟窗清单（票 03）──
  //
  // 清单**从 `events` 夹具派生**（凡 Up/Down 盘一律入列），不另立第二份窗口夹具：真 BFF 也是
  // 「按锚算 slug → 打 gamma → 裁四字段」，两边的成员身份因此天然一致。
  // 🔴 **胜负走真投影 `projectWindowOutcome`**（票 04）：D6 的双条件（event 级 `closed` **且** 价钉到
  // 1/0）只许有一个实现——mock 自己抄一份，就会绿着测旧语义（weather 分桶的前科）。
  await page.route(API_UPDOWN_WINDOWS, async (route) => {
    if (overrides.failSeriesWindows) {
      await route.fulfill({ status: 502, json: { error: "upstream unavailable" } });
      return;
    }
    const windows = events
      .filter((e) => {
        const markets = e["markets"] as { outcomes?: string }[] | undefined;
        return (markets?.[0]?.outcomes ?? "").includes("Up");
      })
      .map((e) => {
        const market = (e["markets"] as Record<string, unknown>[] | undefined)?.[0];
        const closed = e["closed"] === true;
        return {
          slug: e["slug"] as string,
          endMs: Date.parse(e["endDate"] as string),
          outcome: projectWindowOutcome({
            closed,
            outcomes: market?.["outcomes"] as string | undefined,
            outcomePrices: market?.["outcomePrices"] as string | undefined,
          }),
          closed,
        };
      })
      .sort((a, b) => a.endMs - b.endMs);
    await route.fulfill({ json: { windows } });
  });

  // ── Polymarket RTDS 行情 WS：回填首帧（播种）+ 逐秒增量（累积）──
  await page.routeWebSocket(RTDS_WS, (socket) => {
    socket.onMessage((message) => {
      if (message === "PING") return;
      let msg: { subscriptions?: { filters?: string }[] };
      try {
        msg = JSON.parse(String(message)) as typeof msg;
      } catch {
        return;
      }
      const filters = msg.subscriptions?.[0]?.filters;
      if (typeof filters !== "string") return;
      let symbol: string;
      try {
        symbol = (JSON.parse(filters) as { symbol?: string }).symbol ?? "";
      } catch {
        return;
      }
      if (symbol === "") return;

      // 🔴 回填帧照实测形状：`topic` 是 `crypto_prices`（**不是**订阅用的 chainlink topic），
      // 点只有 `{timestamp, value}`、**没有** `full_accuracy_value`。照抄订阅 topic 会让
      // 「按 topic 过滤」的实现在 e2e 里蒙混过关。
      // 同时覆盖两个夹具窗口（远期的 live/pending/settled 用 + 已过期的 awaiting 用）。
      // 落在窗口外的点会被 feed 的 isWithinWindow 剔掉 ⇒ 发超集是安全的，
      // 且省掉「WS mock 得知道当前在看哪个 event」这种它拿不到的信息。
      const seriesFor = (startMs: number) =>
        Array.from({ length: 40 }, (_, i) => ({
          timestamp: startMs + i * 1_000,
          // 首点（= 窗口起始秒）必须**精确等于**代理的 openPrice，见 UPDOWN_OPEN_PRICE。
          value: i === 0 ? UPDOWN_OPEN_PRICE : UPDOWN_OPEN_PRICE + Math.sin(i / 4) * 12,
        }));
      const points = [...seriesFor(AWAITING_WINDOW_START_MS), ...seriesFor(UPDOWN_WINDOW_START_MS)];
      socket.send(
        JSON.stringify({
          payload: { data: points, symbol },
          topic: "crypto_prices",
          type: "subscribe",
        }),
      );
      // 一帧增量（带全精度定点串），验实时追加路径。
      socket.send(
        JSON.stringify({
          payload: {
            full_accuracy_value: "65890123456789000000000",
            symbol,
            timestamp: UPDOWN_WINDOW_START_MS + 41_000,
            value: 65890.123456789,
          },
          topic: "crypto_prices_chainlink",
          type: "update",
        }),
      );
    });
  });

  // ── Polymarket market WS：对每个订阅的 asset 回一帧 book 快照 ──
  // 🔴 帧须按 asset 分账（复用 REST /book 的 `BOOKS_BY_TOKEN`）：曾经不分账、对所有订阅回同一份
  // 0.61/0.63，同一张卡里两个不同 token（如 game 卡两队）就被撞成同一个 %，读数假装可信实则同源。
  await page.routeWebSocket(POLYMARKET_WS, (socket) => {
    socket.onMessage((message) => {
      // 心跳直接忽略（transport 发裸文本 "PING"）。
      if (message === "PING") return;
      let msg: { assets_ids?: unknown };
      try {
        msg = JSON.parse(String(message)) as typeof msg;
      } catch {
        return;
      }
      const assetIds = Array.isArray(msg.assets_ids) ? msg.assets_ids : [];
      const frames = assetIds
        .filter((id): id is string => typeof id === "string")
        .map((assetId) => ({
          event_type: "book",
          asset_id: assetId,
          ...(BOOKS_BY_TOKEN[assetId] ?? GENERIC_BOOK),
        }));
      if (frames.length > 0) socket.send(JSON.stringify(frames));
    });
  });

  return chain;
}
