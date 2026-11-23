/**
 * PerpsInfoRepository — Perps context 的 `/info` 读 ACL。
 *
 * 把 HL `meta.universe[i]` 转成本 context 的 `PerpMarket` 读投影实体。
 * 消费 shared-kernel 的 InfoClient；不做领域计算（只做 SDK→domain shape 转换）。
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import {
  classifyMarket,
  createAbortError,
  mapCandle,
  readRecentTimeRange,
  readTimeRange,
  type Address,
  type AllMids,
  type Candle,
  type CandleSnapshotRequest,
  type Cloid,
} from "@sigla/shared-kernel/server";

import type { OrderAuthority } from "../application/order/submit/OrderSubmitter";
import type { HlMarginTables } from "../domain/calculators/MMRCalculator";
import { referralDiscountedFeeRates } from "../domain/calculators/referralDiscountedFeeRates";
import type {
  FeeScheduleDto,
  HistoricalOrderEntry,
  OpenOrder,
  StakingDiscountTierDto,
  TwapHistoryEntry,
  UserFees,
  UserFill,
  UserFunding,
} from "../domain/entities/AccountDto";
import {
  accountSummaryFromAccountState,
  type AccountSummary,
} from "../domain/entities/AccountSummary";
import type { AssetCtx } from "../domain/entities/AssetCtx";
import type { DailyUserVolumeDto } from "../domain/entities/DailyUserVolume";
import { fillFromUserFill, type Fill } from "../domain/entities/Fill";
import { isMainDexPerpCoin } from "../domain/entities/mainDexPerpCoin";
import type { MarketFundingRate } from "../domain/entities/MarketFundingHistory";
import type { PerpDexMultiverse } from "../domain/entities/PerpDexMultiverse";
import type { PerpOrderMarket } from "../domain/entities/PerpOrderMarket";
import { MAIN_DEX, type PerpsDexAccountRisk } from "../domain/entities/PerpsAccountRiskSlice";
import { TradeCapacity } from "../domain/entities/TradeCapacity";
import {
  mapAccountState,
  mapHistoricalOrderEntry,
  mapOpenOrder,
  mapPerpsDexAccountRiskSlice,
  mapTradeCapacity,
  mapTwapHistoryEntry,
  mapUserFill,
  mapUserFundingEntry,
  type SdkActiveAssetData,
  type SdkClearinghouseState,
  type SdkHistoricalOrderEntry,
  type SdkOpenOrder,
  type SdkSpotClearinghouseState,
  type SdkTwapHistoryEntry,
  type SdkUserFill,
  type SdkUserFundingEntry,
} from "./accountMappers";
import type { SdkPerpDexState } from "./all-dexs-clearinghouse/perDexFallback";
import { ALL_DEXS } from "./allDexsSentinel";
import type { PerpAnnotationsDto, PerpCategoriesDto } from "./catalog/perpCatalogDto";
import {
  projectPerpDexMultiverse,
  type PerpDexDto,
  type PerpDexMultiverseDto,
  type PerpUniverseItemDto,
} from "./catalog/perpDexMultiverseDto";
import {
  decodePredictedFundingsDto,
  type PredictedFundingsDto,
} from "./catalog/predictedFundingsDto";
import type { BboSnapshot, L2BookSnapshot, PerpTrade, RawLevel } from "./realtime/perpsChannels";
import { mapRecentTrade } from "./recentTradeMapper";

/** 资金费「最近一页」回看窗口（HL `userFunding` 必填 startTime）：近 7 天。全量读（`getUserFundingAll`）从 0 起，不受此限。 */
const FUNDING_RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** 全量读下沿：0 = 账户首条（SIGLA-1248）。 */
const FUNDING_ALL_FLOOR_MS = 0;
/** 资金费满页时反向回看的首个窗口（每小时结算一次），之后逐次翻倍。 */
const FUNDING_RECENT_SPAN_MS = 60 * 60 * 1000;

/** 主 perp DEX（{@link MAIN_DEX}）的抵押 token（USDC = spot token 0）。 */
const MAIN_DEX_COLLATERAL_TOKEN = 0;

/** HL 时间范围响应单页上限。 */
const INFO_TIME_RANGE_PAGE_SIZE = 500;
/**
 * `userFillsByTime` 单页上限 2000 条，且只能取到最近 10000 笔
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills-by-time）。
 */
const FILLS_BY_TIME_PAGE_SIZE = 2000;

/** HL `meta.universe[i]` 的最小结构（避免硬绑 SDK valibot schema 类型）。 */
interface UniverseItem {
  readonly name: string;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated?: boolean;
  readonly isDelisted?: boolean;
  /** margin tier 表 id；≤ 50 时 id 本身即 maxLeverage（见 buildMarginTiers）。 */
  readonly marginTableId?: number;
  /** `"strictIsolated"` / `"noCross"` 等；pre-launch 判据依赖它（见 isPreLaunchMarket）。 */
  readonly marginMode?: string;
}

/** HL `allPerpMetas` 的单项（每个 perp DEX 一份 meta）。 */
interface PerpDexMeta {
  readonly universe: ReadonlyArray<UniverseItem>;
  readonly marginTables?: HlMarginTables;
  /** 该 DEX 的抵押 token index（主 DEX 为 USDC）。 */
  readonly collateralToken: number;
}

/** HL `perpDexs` 的单项；`null` = 主 DEX（HL 保证与 allPerpMetas 同序）。 */
interface PerpDexInfo {
  readonly name: string;
}

/** wire universe 项 → DTO：只留投影用得到的字段（落盘体积 + 不把 SDK 未声明字段带进缓存）。 */
function decodeUniverseItem(u: UniverseItem): PerpUniverseItemDto {
  return {
    name: u.name,
    szDecimals: u.szDecimals,
    maxLeverage: u.maxLeverage,
    ...(u.onlyIsolated === undefined ? {} : { onlyIsolated: u.onlyIsolated }),
    ...(u.isDelisted === undefined ? {} : { isDelisted: u.isDelisted }),
    ...(u.marginTableId === undefined ? {} : { marginTableId: u.marginTableId }),
    ...(u.marginMode === undefined ? {} : { marginMode: u.marginMode }),
  };
}

/**
 * 只留本 DEX universe 引用到的 margin table。每个 HIP-3 meta 都带一整份 `marginTables`
 * （testnet 实测 268 个 DEX 共 1701 张、仅 84 张被引用，占 DTO 的 ~80%），全留会让落盘的
 * multiverse DTO 膨胀到 ~600KB；投影只按 `marginTableId` 查表，裁掉未引用的不改变任何结果。
 */
function referencedMarginTables(meta: PerpDexMeta): HlMarginTables {
  const referenced = new Set(meta.universe.map((u) => u.marginTableId));
  return (meta.marginTables ?? []).filter(([id]) => referenced.has(id));
}

/** 续页从页尾时间本身续读会重读同一时刻的行；行身份 = time + coin（每小时每 coin 一条结算），升序返回。 */
function dedupeFundings(rows: ReadonlyArray<UserFunding>): ReadonlyArray<UserFunding> {
  const byKey = new Map<string, UserFunding>();
  for (const row of rows) byKey.set(`${String(row.time)}-${row.coin}`, row);
  return [...byKey.values()].sort((a, b) => a.time - b.time);
}

export class PerpsInfoRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  /** 按原 cloid 查询权威订单状态；unknownOid 与查询失败由上层分别处理。 */
  async getOrderAuthority(addr: Address, cloid: Cloid): Promise<OrderAuthority> {
    const response = await this.client.orderStatus({ user: addr, oid: cloid });
    if (response.status === "unknownOid") return { status: "unknownOid" };
    const orderStatus = response.order.status;
    const oid = response.order.order.oid;
    if (orderStatus === "rejected" || orderStatus.endsWith("Rejected")) {
      return { status: "rejected", orderStatus };
    }
    return { status: "existing", orderStatus, oid, remainingSize: response.order.order.sz };
  }

  /**
   * 拉全 perp-dex multiverse 的 wire DTO → 一次取数、两个投影（ADR-0107 + 其 Addendum）。
   * 缓存单元是 DTO，实体经 {@link projectPerpDexMultiverse} 记忆化投影（ADR-0169）。
   *
   * 取数是**一次** `perpDexs` + `allPerpMetas`：后者单次返回全部 DEX 的 universe（实测 testnet
   * 257 个 DEX / 916 个资产），不逐 DEX 发请求——逐 DEX 会打穿 HL 1200/min IP 预算（前科
   * SIGLA-364）。`perpDexs` 与 `allPerpMetas` 同序，index 0 的 `null` 表示主 DEX。
   * 市场投影与 collateral 投影都从这一次载荷派生（SIGLA-438：两条 query key 各拉一遍是纯浪费）。
   *
   * 每份 meta 自带 `marginTables`，投影时逐 coin 按 `marginTableId` 解析真实 margin tiers 挂到
   * 实体上（SIGLA-98）——不额外发请求。meta 没带这两个字段时退化单档（PerpMarket 兜底）。
   *
   * `assetIndex` 是 HL wire asset id 而非数组下标：主 DEX 等于下标，HIP-3 走官方公式
   * （见 {@link hlAssetId}），因此下游拿它填 action 的 `a` 字段恒正确。
   */
  async getPerpDexMultiverseDto(): Promise<PerpDexMultiverseDto> {
    // 🔴 perpDexs 失败必须 fail-soft：主 DEX 视图根本不需要 dex 名（index 0 恒 null），
    // 而 429 在 web 壳是**不重试**的（queryClient retryQuery），硬依赖会让 universe 明明拿到了
    // 却整条 query 被拒 → 交易页/图表/持仓/收藏条全空。限流风暴的前科见 SIGLA-364。
    // 拿不到名字的 HIP-3 meta 由下面「同序断裂」那条守卫整份跳过。
    // fail-soft 只对市场投影成立：它同时把 dexRosterComplete 打成 false，让 collateral
    // 投影 fail-closed（残缺 map 会让风险闸提前判「名单齐了」，见 PerpDexMultiverse）。
    let dexRosterFetched = true;
    const [dexs, metas] = await Promise.all([
      (this.client.perpDexs() as unknown as Promise<ReadonlyArray<PerpDexInfo | null>>).catch(
        () => {
          dexRosterFetched = false;
          return [] as ReadonlyArray<PerpDexInfo | null>;
        },
      ),
      this.client.allPerpMetas() as unknown as Promise<ReadonlyArray<PerpDexMeta | null>>,
    ]);

    const dexes: PerpDexDto[] = [];
    let sequenceIntact = true;
    metas.forEach((meta, dexIndex) => {
      if (!meta) return;
      const perpDex = dexIndex === 0 ? null : (dexs[dexIndex]?.name ?? null);
      // 同序保证断裂时（dex 缺失）跳过整份 meta：宁可少列市场，也不把 coin 挂到错误的 DEX 上。
      if (dexIndex !== 0 && perpDex === null) {
        sequenceIntact = false;
        return;
      }
      dexes.push({
        perpDex,
        dexIndex,
        collateralToken: meta.collateralToken,
        universe: meta.universe.map(decodeUniverseItem),
        marginTables: referencedMarginTables(meta),
      });
    });
    return { dexes, dexRosterComplete: dexRosterFetched && sequenceIntact };
  }

  /** {@link getPerpDexMultiverseDto} 的实体投影（脚本 / 集成测试用；hook 走 DTO 缓存 + 投影）。 */
  async getPerpDexMultiverse(): Promise<PerpDexMultiverse> {
    return projectPerpDexMultiverse(await this.getPerpDexMultiverseDto());
  }

  /** 最近市场成交快照；与 `trades` WS 解码为同一读模型。 */
  async getRecentTrades(coin: string, signal?: AbortSignal): Promise<ReadonlyArray<PerpTrade>> {
    const trades = await this.client.recentTrades({ coin }, signal);
    return trades.map(mapRecentTrade);
  }

  /**
   * 真实 BBO 首帧种子。
   *
   * HL `bbo` WS channel **只在 BBO 变化时推帧**、订阅时不发快照，冷门 perp / HIP-3 dex 上
   * 可能几分钟没有一帧；故订阅同时拉一次 **full precision**（不传 `nSigFigs`/`mantissa`）的
   * `l2Book` 补首帧。这不是「从分组档回退」——full precision 首档逐字就是真实 BBO。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot
   */
  async getBboSnapshot(coin: string, signal?: AbortSignal): Promise<BboSnapshot | undefined> {
    const book = await this.client.l2Book({ coin }, signal);
    if (book === null) return undefined;
    const toLevel = (level: { px: string; sz: string } | undefined): RawLevel | null =>
      level === undefined ? null : { px: level.px, sz: level.sz };
    return {
      coin,
      time: book.time,
      bid: toLevel(book.levels[0][0]),
      ask: toLevel(book.levels[1][0]),
    };
  }

  /**
   * 一次 `l2Book` 快照（每侧至多 20 档）。`nSigFigs` 缺省 = full precision；给 2 – 5 时 HL 把档位按有效数字聚合，
   * 聚合档的首档**不是**真实 BBO（桶宽吞掉价差），价差一律取 full precision 那一份。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot
   */
  async getL2Book(coin: string, nSigFigs?: 2 | 3 | 4 | 5): Promise<L2BookSnapshot | undefined> {
    const book = await this.client.l2Book(nSigFigs === undefined ? { coin } : { coin, nSigFigs });
    if (book === null) return undefined;
    const toLevels = (side: ReadonlyArray<{ px: string; sz: string }>): RawLevel[] =>
      side.map((level) => ({ px: level.px, sz: level.sz }));
    return {
      coin,
      time: book.time,
      bids: toLevels(book.levels[0]),
      asks: toLevels(book.levels[1]),
    };
  }

  /**
   * 单 (user, coin) 的逐方向可用额度 / 最大可下量（HL `activeAssetData`，WS 订阅同形的 `/info` 一次性读）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-active-asset-data
   */
  async getTradeCapacity(addr: Address, coin: string): Promise<TradeCapacity> {
    const raw = (await this.client.activeAssetData({
      user: addr,
      coin,
    })) as unknown as SdkActiveAssetData;
    return new TradeCapacity(mapTradeCapacity(raw));
  }

  /** 拉账户状态(perp clearinghouse + spot 抵押)→ AccountSummary 读模型(unified 口径)。 */
  async getAccountState(addr: Address): Promise<AccountSummary> {
    return (await this.getMainDexAccount(addr)).summary;
  }

  /**
   * 主 DEX 账户的两个投影，同一次 `clearinghouseState` + `spotClearinghouseState` 读出：
   * `summary`（持仓 / 强平价 / 可提取额）与 `risk`（喂 portfolio `buildAccountModeSummary` 的风险切片）。
   * 服务端消费方（`@sigla/perps/server`）按次计 HL 权重，故不各读一遍。
   *
   * 主 DEX 抵押恒为 USDC（spot token 0），`collateralToken` 直接给常量，不引 multiverse 名单；
   * HIP-3 DEX 不在此读内（壳走 `allDexsClearinghouseState` WS）。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary
   */
  async getMainDexAccount(
    addr: Address,
  ): Promise<{ readonly summary: AccountSummary; readonly risk: PerpsDexAccountRisk }> {
    const [perp, spot] = await Promise.all([
      this.client.clearinghouseState({ user: addr }) as Promise<unknown>,
      this.client.spotClearinghouseState({ user: addr }) as Promise<unknown>,
    ]);
    const state = mapAccountState(
      addr,
      perp as SdkClearinghouseState,
      spot as SdkSpotClearinghouseState,
    );
    return {
      summary: accountSummaryFromAccountState(state),
      risk: {
        ...mapPerpsDexAccountRiskSlice(
          MAIN_DEX,
          perp as Parameters<typeof mapPerpsDexAccountRiskSlice>[1],
        ),
        collateralToken: MAIN_DEX_COLLATERAL_TOKEN,
      },
    };
  }

  /**
   * 单个 Perp DEX 的 clearinghouse wire 原样（`clearinghouseState({ user, dex })`，权重 2）。
   * `allDexsClearinghouseState` 断流时按 DEX 兜底用（ADR-0324 决定 3）：交出 wire 不解码，
   * 由与 WS 同一套风险 / 持仓切片解码器落地，两条源的切片口径一致。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary
   */
  async getPerpDexClearinghouseState(addr: Address, dex: string): Promise<SdkPerpDexState> {
    return this.client.clearinghouseState({ user: addr, dex });
  }

  /**
   * 历史 K 线快照（HL `candleSnapshot`，单次至多 5000 根），解码为 kernel 中立 `Candle`。
   * 壳的图表走 kernel `candleFeed`（带 429 重试 + WS）；本读供服务端一次性取数。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot
   */
  async getCandleSnapshot(
    req: CandleSnapshotRequest,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<Candle>> {
    const raw = await this.client.candleSnapshot(
      {
        coin: req.coin,
        interval: req.interval,
        startTime: req.startTime,
        ...(req.endTime !== undefined ? { endTime: req.endTime } : {}),
      },
      signal,
    );
    return raw.map(mapCandle);
  }

  /**
   * 指定 perp DEX 的 mid 一次性快照（HL `allMids` 带 `dex`）。WS allMids 不带 dex 只覆盖第一个
   * perp DEX，HIP-3 coin 的 mid 要按 DEX 另取（Close All 补价用，SIGLA-1076）。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-mids-for-all-coins
   */
  async getAllMids(dex: string): Promise<AllMids> {
    return this.client.allMids({ dex });
  }

  /**
   * 预测资金费率快照（HL / Binance / Bybit 对比，SIGLA-1368 Funding Comparison 页）。
   * 页面加载时拉**一次**，不轮询（官方页面同此行为）。只覆盖第一个 perp dex，HIP-3 市场不在内。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-predicted-funding-rates-for-different-venues
   */
  async getPredictedFundingsDto(): Promise<PredictedFundingsDto> {
    const raw = await this.client.predictedFundings();
    return decodePredictedFundingsDto(raw);
  }

  /**
   * 当前挂单。用 `frontendOpenOrders`（富 shape）而非精简 `openOrders`——前者带
   * orderType / triggerCondition 等展示语义字段，与 WS openOrders channel 同形（两源不分叉）。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-open-orders-with-additional-frontend-info
   *
   * `dex` 省略默认只回第一个 perp DEX，HIP-3 挂单全线不可见（SIGLA-1290）。`"ALL_DEXS"`
   * 是文档未写的全 DEX 哨兵值（官方前端 bundle 用于 openOrders / twapStates 订阅，
   * testnet 实测可用，见 docs/spikes/hl-open-orders-all-dexs/FINDINGS.md）。
   */
  async getOpenOrders(addr: Address): Promise<ReadonlyArray<OpenOrder>> {
    const raw = (await this.client.frontendOpenOrders({
      user: addr,
      dex: ALL_DEXS,
    })) as unknown as ReadonlyArray<SdkOpenOrder>;
    return raw.filter((order) => classifyMarket(order.coin) === "perp").map(mapOpenOrder);
  }

  /**
   * 订单历史（每个状态事件一条、order 为该时点快照；上限 2000 条 entry、混含 spot 单——
   * mainnet 实测 + https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-historical-orders）。
   * 不在此过滤 spot：repo 只做 shape 转换，perps 视图按 coin 查不到 PerpMarket 丢弃。
   */
  async getHistoricalOrders(
    addr: Address,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<HistoricalOrderEntry>> {
    const raw = (await this.client.historicalOrders(
      { user: addr },
      signal,
    )) as unknown as ReadonlyArray<SdkHistoricalOrderEntry>;
    return raw.map(mapHistoricalOrderEntry);
  }

  /** 可见窗口成交由 HL 聚合；一条响应对应一个读模型。 */
  async getUserFillsByTime(
    addr: Address,
    coin: string,
    startTime: number,
    endTime: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<UserFill>> {
    const raw = await this.client.userFillsByTime(
      { user: addr, startTime, endTime, aggregateByTime: true },
      signal,
    );
    return raw.filter((fill) => fill.coin === coin).map(mapUserFill);
  }

  /**
   * 时间窗 `[startTime, endTime]` 内**主 perp DEX** 的全部成交（不按时间聚合，逐笔；满 2000 条按末条时间续页，
   * 按 tid 去重）。HL 只保留最近 10000 笔，更早的读不到。服务端复盘读（bot `hl__get_trade_history`）。
   */
  async getMainDexFillsInWindow(
    addr: Address,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<UserFill>> {
    const rows = await readTimeRange(
      async (start, end) => {
        const raw = (await this.client.userFillsByTime({
          user: addr,
          startTime: start,
          endTime: end,
        })) as unknown as ReadonlyArray<SdkUserFill>;
        return {
          rows: raw,
          isFull: raw.length >= FILLS_BY_TIME_PAGE_SIZE,
          lastTime: raw.at(-1)?.time ?? null,
        };
      },
      startTime,
      endTime,
    );
    const byTid = new Map<number, SdkUserFill>();
    for (const row of rows) if (isMainDexPerpCoin(row.coin)) byTid.set(row.tid, row);
    return [...byTid.values()].map(mapUserFill);
  }

  /** 时间窗内**主 perp DEX** 的资金费收付（500 条/页正向续读，time+coin 去重）。 */
  async getMainDexFundingInWindow(
    addr: Address,
    startTime: number,
    endTime: number,
  ): Promise<ReadonlyArray<UserFunding>> {
    const rows = await readTimeRange(
      (start, end) => this.readUserFundingPage(addr, start, end),
      startTime,
      endTime,
    );
    return dedupeFundings(rows).filter((row) => isMainDexPerpCoin(row.coin));
  }

  /**
   * 首笔成交时刻：`userFillsByTime` 从 `startTime: 0` 读首页（返回按时间升序、单页 ≤ 2000 条）。
   * HL 只保留最近 10000 笔，极老的账户只能拿到仍保留的最早一笔；没有任何成交返回 `null`。
   */
  async getFirstFillAt(addr: Address, signal?: AbortSignal): Promise<number | null> {
    const raw = (await this.client.userFillsByTime(
      { user: addr, startTime: 0 },
      signal,
    )) as unknown as ReadonlyArray<SdkUserFill>;
    if (raw.length === 0) return null;
    return raw.reduce((earliest, fill) => Math.min(earliest, fill.time), Number.POSITIVE_INFINITY);
  }

  /** 最近成交。 */
  async getUserFills(addr: Address, aggregateByTime = false): Promise<ReadonlyArray<UserFill>> {
    const raw = (await this.client.userFills({
      user: addr,
      ...(aggregateByTime ? { aggregateByTime: true } : {}),
    })) as unknown as ReadonlyArray<SdkUserFill>;
    return raw.filter((fill) => classifyMarket(fill.coin) === "perp").map(mapUserFill);
  }

  /**
   * 最近成交里属于**主 perp DEX** 的部分：单次 `userFills`（HL 至多回最近 2000 笔），请求数恒为 1。读第三方地址
   * （bot `hl__get_trader`）用它——时间窗翻页对高频账户会连发几十页被限流。
   */
  async getMainDexRecentFills(addr: Address): Promise<ReadonlyArray<UserFill>> {
    const raw = (await this.client.userFills({
      user: addr,
    })) as unknown as ReadonlyArray<SdkUserFill>;
    return raw.filter((fill) => isMainDexPerpCoin(fill.coin)).map(mapUserFill);
  }

  /** TWAP 历史（HL `twapHistory`）：每条 = 一次状态事件 + 状态快照。 */
  async getTwapHistory(addr: Address): Promise<ReadonlyArray<TwapHistoryEntry>> {
    const raw = (await this.client.twapHistory({
      user: addr,
    })) as unknown as ReadonlyArray<SdkTwapHistoryEntry>;
    return raw.map(mapTwapHistoryEntry);
  }

  /** TWAP 子单成交（HL `userTwapSliceFills`）；取 `.fill` 归一为 UserFill（twapId 不展示，丢弃）。 */
  async getTwapSliceFills(addr: Address): Promise<ReadonlyArray<UserFill>> {
    const raw = (await this.client.userTwapSliceFills({ user: addr })) as unknown as ReadonlyArray<{
      readonly fill: SdkUserFill;
    }>;
    return raw.map((r) => mapUserFill(r.fill));
  }

  /**
   * 资金费历史「最近一页」（交易页）：近 7 天窗口里**最近**的记录（升序，按 time+coin 去重）。
   *
   * HL `userFunding` 按 startTime 升序、单次至多 500 条，超出的从新端截掉——多币种账户直接查全历史只拿到
   * 窗口开头最旧的一页。不满一页一次请求了事；满页则从现在起反向分段回看凑够一页（`readRecentTimeRange`），
   * 不会把全历史读下来。全量读见 `getUserFundingAll`。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
   * · https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination
   */
  async getUserFunding(
    addr: Address,
    now: number = Date.now(),
  ): Promise<ReadonlyArray<UserFunding>> {
    const { rows } = await readRecentTimeRange({
      readPage: (startTime, endTime) => this.readUserFundingPage(addr, startTime, endTime),
      floor: now - FUNDING_RECENT_WINDOW_MS,
      now,
      initialSpanMs: FUNDING_RECENT_SPAN_MS,
      target: INFO_TIME_RANGE_PAGE_SIZE,
    });
    return dedupeFundings(rows);
  }

  /**
   * 资金费历史全量（Portfolio View All，SIGLA-1248）：从账户首条正向按 500 条/段读到现在。
   * 续页以上段末条时间本身作下一 `startTime`（同一整点多币种共用结算时间，+1 会漏被页尾切开的那批），
   * 重叠行按 time+coin 去重；段不满 500 即读完。
   */
  async getUserFundingAll(
    addr: Address,
    now: number = Date.now(),
  ): Promise<ReadonlyArray<UserFunding>> {
    const rows = await readTimeRange(
      (startTime, endTime) => this.readUserFundingPage(addr, startTime, endTime),
      FUNDING_ALL_FLOOR_MS,
      now,
    );
    return dedupeFundings(rows);
  }

  private async readUserFundingPage(
    addr: Address,
    startTime: number,
    endTime: number,
  ): Promise<{ rows: UserFunding[]; isFull: boolean; lastTime: number | null }> {
    const raw = (await this.client.userFunding({
      user: addr,
      startTime,
      endTime,
    })) as unknown as ReadonlyArray<SdkUserFundingEntry>;
    return {
      rows: raw.map(mapUserFundingEntry),
      isFull: raw.length >= INFO_TIME_RANGE_PAGE_SIZE,
      lastTime: raw.at(-1)?.time ?? null,
    };
  }

  /**
   * 市场资金费率历史。时间范围响应最多 500 条，按最后时间戳继续翻页。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination
   */
  async getMarketFundingHistory(
    coin: string,
    startTime: number,
    endTime: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<MarketFundingRate>> {
    const rows: MarketFundingRate[] = [];
    let pageStartTime = startTime;

    while (pageStartTime <= endTime) {
      if (signal?.aborted)
        throw signal.reason instanceof Error ? signal.reason : createAbortError();
      const page = await this.client.fundingHistory(
        { coin, startTime: pageStartTime, endTime },
        signal,
      );
      if (signal?.aborted)
        throw signal.reason instanceof Error ? signal.reason : createAbortError();
      rows.push(
        ...page.map(({ coin: rowCoin, fundingRate, time }) => ({
          coin: rowCoin,
          fundingRate,
          time,
        })),
      );

      if (page.length < INFO_TIME_RANGE_PAGE_SIZE) break;
      const lastRow = page.at(-1);
      if (!lastRow) break;
      pageStartTime = lastRow.time + 1;
    }

    return rows;
  }

  /** 用户实际生效费率（HL `userFees` → perps + spot 两套 taker / maker，已叠加 referral 折扣）。 */
  async getUserFees(addr: Address): Promise<UserFees> {
    const raw = (await this.client.userFees({ user: addr })) as unknown as {
      readonly dailyUserVlm: ReadonlyArray<DailyUserVolumeDto>;
      readonly userCrossRate: string;
      readonly userAddRate: string;
      readonly userSpotCrossRate?: string;
      readonly userSpotAddRate?: string;
      readonly activeReferralDiscount?: string;
      readonly feeSchedule?: FeeScheduleDto;
      readonly activeStakingDiscount?: StakingDiscountTierDto;
    };
    const perps = referralDiscountedFeeRates(
      { takerRate: raw.userCrossRate, makerRate: raw.userAddRate },
      raw.activeReferralDiscount ?? "0",
    );
    const spot =
      raw.userSpotCrossRate !== undefined && raw.userSpotAddRate !== undefined
        ? referralDiscountedFeeRates(
            { takerRate: raw.userSpotCrossRate, makerRate: raw.userSpotAddRate },
            raw.activeReferralDiscount ?? "0",
          )
        : undefined;
    return {
      dailyUserVlm: raw.dailyUserVlm,
      ...perps,
      ...(spot === undefined
        ? {}
        : { spotTakerRate: spot.takerRate, spotMakerRate: spot.makerRate }),
      ...(raw.feeSchedule === undefined ? {} : { feeSchedule: raw.feeSchedule }),
      ...(raw.activeStakingDiscount === undefined
        ? {}
        : { activeStakingDiscount: raw.activeStakingDiscount }),
      ...(raw.activeReferralDiscount === undefined
        ? {}
        : { activeReferralDiscount: raw.activeReferralDiscount }),
    };
  }

  /**
   * 主 DEX 的 ctx 一次性快照（HL `metaAndAssetCtxs` → [meta, ctxs[]]，ctxs[i] 对齐 universe[i]）。
   * 只供 `scripts/` 诊断脚本；UI 的全市场 ctx 走 WS `allDexsAssetCtxs`（ADR-0152）。返回 coin → AssetCtx。
   */
  async getAllAssetCtxs(): Promise<ReadonlyMap<string, AssetCtx>> {
    const [meta, ctxs] = (await this.client.metaAndAssetCtxs()) as unknown as [
      { readonly universe: ReadonlyArray<UniverseItem> },
      ReadonlyArray<AssetCtx>,
    ];
    const map = new Map<string, AssetCtx>();
    meta.universe.forEach((u, i) => {
      const ctx = ctxs[i];
      if (ctx) map.set(u.name, ctx);
    });
    return map;
  }

  /**
   * 主 DEX 的下单元数据 + 当帧 mark（HL `metaAndAssetCtxs`，与 {@link getAllAssetCtxs} 同一请求体）：bot 写管线报价用
   *（SIGLA-1832）。主 DEX 的 asset id = universe 下标（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids）。
   */
  async getMainDexOrderMarkets(): Promise<ReadonlyMap<string, PerpOrderMarket>> {
    const [meta, ctxs] = (await this.client.metaAndAssetCtxs()) as unknown as [
      { readonly universe: ReadonlyArray<UniverseItem> },
      ReadonlyArray<AssetCtx>,
    ];
    const map = new Map<string, PerpOrderMarket>();
    meta.universe.forEach((u, assetIndex) => {
      const ctx = ctxs[assetIndex];
      if (!ctx) return;
      map.set(u.name, {
        coin: u.name,
        assetIndex,
        szDecimals: u.szDecimals,
        maxLeverage: u.maxLeverage,
        onlyIsolated: u.onlyIsolated === true,
        isDelisted: u.isDelisted === true,
        markPx: ctx.markPx,
        midPx: ctx.midPx,
      });
    });
    return map;
  }

  /** Perp 静态注解（HL `perpConciseAnnotations` → [coin, {category, displayName?, keywords?}][]）。 */
  async getPerpAnnotations(): Promise<PerpAnnotationsDto> {
    const raw = (await this.client.perpConciseAnnotations()) as unknown as ReadonlyArray<
      readonly [
        string,
        {
          readonly category: string;
          readonly displayName?: string;
          readonly keywords?: ReadonlyArray<string>;
        },
      ]
    >;
    return raw.map(([coin, a]) => ({
      coin,
      category: a.category,
      ...(a.displayName !== undefined ? { displayName: a.displayName } : {}),
      // 空数组与缺省同义，一律不带这个键——下游只需判 `undefined` 一种缺省态。
      // 用 `Array.isArray` 而不是 `!== undefined`：SDK 只校验请求、不校验 `/info` 响应体。
      // HL 哪天对某个 asset 发 `"keywords": null`，`.length` 就在这里抛 ⇒ queryFn reject ⇒
      // `usePerpAnnotations` 整个塌成空 map，连 `displayName` 都一起没（全 HIP-3 市场退回裸 coin）。
      ...(Array.isArray(a.keywords) && a.keywords.length > 0 ? { keywords: a.keywords } : {}),
    }));
  }

  /**
   * Perp builder 自报分类，原样 tuple 表（缓存单元；map 投影见 `projectPerpCategories`），不清洗 category 文本。
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories
   */
  async getPerpCategories(): Promise<PerpCategoriesDto> {
    return (await this.client.perpCategories()).map(
      ([coin, category]) => [coin, category] as const,
    );
  }
}

const windowFillProjections = new WeakMap<ReadonlyArray<UserFill>, ReadonlyArray<Fill>>();

export function projectUserFillsByTime(fills: ReadonlyArray<UserFill>): ReadonlyArray<Fill> {
  const cached = windowFillProjections.get(fills);
  if (cached) return cached;
  const result = fills.map(fillFromUserFill);
  windowFillProjections.set(fills, result);
  return result;
}
