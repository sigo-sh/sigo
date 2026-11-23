/**
 * PredictionEvent — 一个可浏览的预测事件（卡片 / 容器），对应 Gamma `GET /events` 的一个 event，
 * 聚合一个或多个 `PredictionMarket`。见 CONTEXT.md §PredictionEvent / §Event Kind。
 *
 * identity = Gamma `id`；URL 标识 = 服务端 `slug`（采信、不合成）。财务字段（volume/volume24hr/liquidity）
 * 经 `safeBN` 归一化为 BigNumber（Gamma event 级返回 number，`safeBN` 兼容 number|string）。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import {
  CRYPTO_ASSETS,
  CRYPTO_CADENCE_SLUGS,
  CRYPTO_COIN_SLUGS,
  CRYPTO_MARKET_TYPE_SLUGS,
  resolveCryptoAsset,
  type CryptoCadence,
  type CryptoCoin,
  type CryptoMarketType,
} from "../value-objects/cryptoTaxonomy";
import type { PredictionMarket } from "./PredictionMarket";

/** 卡片形态分流（Phase-1 渲染判据，CONTEXT.md §Event Kind）。 */
export type PredictionEventKind = "binary" | "multi" | "unsupported";

/**
 * 赛事一方队伍的资料（Gamma event `teams[]` 裁到 4 字段，PRD D6）——**归一化投影，不带派生**：
 * 与盘口两侧的对齐（靠 `name` 字符串）、队标占位、撞色回退全在卡片投影里做。
 *
 * `name` 之外三项缺省 null（各自独立降级：无队标出中性占位、无队色出中性色、无短名退回队名，
 * PRD D7）——**绝不因为缺一项就丢掉这一队**。
 */
export interface PredictionEventTeam {
  /** 队名（与 moneyline outcome 字符串实测逐字相同——PRD D7 的对齐键）。 */
  readonly name: string;
  /**
   * 展示用短名（网球 `"E. Svitolina"`，队名是 `"Elina Svitolina"`）；电竞队实测恒 null。
   * 卡上的队名行与按钮印的是 `alias ?? name`（官网实测）——**不是** gamma `abbreviation`，
   * 那是小写代号（`"svitoli"`），见 `GammaTeamDto` 注释。
   */
  readonly alias: string | null;
  readonly logo: string | null;
  /** 队品牌色 hex（运行时数据，非设计常量）。 */
  readonly color: string | null;
  /**
   * 战绩串（NFL `"8-9-0"` / MLB `"61-53"`）——**原样透传，不含「视同无」判据**：占位串
   * （`"0-0"` / `"0-0-0"`）在卡片投影里才归一化成 null（`normalizeTeamRecord`），
   * 与 `score` / `period` 同款分工（ACL 与实体不做业务判断）。
   */
  readonly record: string | null;
}

export interface PredictionEventFields {
  /** Gamma event `id`。 */
  readonly id: string;
  /** 服务端稳定 human-readable slug（URL 标识）。 */
  readonly slug: string;
  readonly title: string;
  /** 事件缩略图 URL；缺省 null。 */
  readonly imageUrl: string | null;
  /** 截止时间 ISO 串；缺省 null。 */
  readonly endDateIso: string | null;
  /** 累计成交额（USDC，全周期）。 */
  readonly volume: NumericInput;
  /** 24h 成交量（USDC）。 */
  readonly volume24hr: NumericInput;
  /** 流动性（USDC）。 */
  readonly liquidity: NumericInput;
  /** event 级成交指标是否完整可用；缺失时金额字段仍以 BigNumber 0 归一，但不应当展示为真实 0。 */
  readonly metricsAvailable?: boolean;
  /** neg-risk 结构（读端不碰，仅透传）。 */
  readonly negRisk: boolean;
  /**
   * Gamma event `tags[]` 的 slug 数组（crypto surface facet 派生源，findings/02）。
   * 缺省 `[]`（历史构造点不传 tags；ACL 已守卫 malformed → 空数组）。
   */
  readonly tags?: readonly string[];
  /**
   * 滚动系列身份（Gamma event `seriesSlug`，如 `"btc-up-or-down-5m"`）；缺省 null。
   * 滚动 cadence collapse 的分组键——比 coin tag 稳（HYPE 无 curated coin tag 但有 seriesSlug，findings/03）。
   */
  readonly seriesSlug?: string | null;
  /**
   * 所属系列的**数字 id**（Gamma `series[0].id`，如 `"10158"`）；无系列 → null。
   * 评论流归属的键——上游 `/comments` 只认数字 id，`seriesSlug` 挂不上（ADR-0088 D2）。
   * 缺省 null（历史构造点不传；浏览线格式刻意不带它，见 `BrowseWireDroppedKeys`）。
   */
  readonly seriesId?: string | null;
  /** 该 event 自己的评论数（**窗级**——滚动系列每个新窗恒 0）；缺省 0。 */
  readonly commentCount?: number | null;
  /** 整条系列的评论数（`series[0].commentCount`）；无系列 → null。 */
  readonly seriesCommentCount?: number | null;
  /** Gamma event 级 `closed`；搜索结果的 resolved/active 筛选只认它，不把 `ended` 混作结算。 */
  readonly isResolved?: boolean;
  /** Gamma event 级 `new`；搜索结果的 Newest 排序优先使用该标记。 */
  readonly isNew?: boolean;
  /** Gamma event 级创建时间；缺失时 Newest 回落成交量排序。 */
  readonly createdAtIso?: string | null;
  /**
   * 体育/电竞赛事 live 三字段（普通盘无——缺省 `live/ended=false`、`startTime=null`）。live 判据 = `isLiveGame`
   * （`live && !ended && startTime<=now && endDate>now`，剔 stale/预开赛，ADR-0078 D5）。
   */
  readonly live?: boolean;
  readonly ended?: boolean;
  readonly startTimeIso?: string | null;
  /** 赛事双方队伍资料；普通盘缺省 `[]`（顺序 = gamma 原序，**不假设 home/away**，ADR-0078 D3）。 */
  readonly teams?: readonly PredictionEventTeam[];
  /**
   * 当前比分的**原样展示串**（按 sport 异构、无上游契约：`"000-000|2-1|Bo3"` / `"0-0"` /
   * `"6-2, 5-7, 0-4"`）；缺省 null。**实体不解析**——白名单解析在卡片投影（PRD D8）。
   */
  readonly score?: string | null;
  /** 赛程进度的原样展示串（`"3/3"` / `"Top 1st"` / `"S3"`）；缺省 null。同 `score`，实体不解析。 */
  readonly period?: string | null;
  readonly markets: readonly PredictionMarket[];
}

export class PredictionEvent implements PredictionEventFields {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly imageUrl: string | null;
  readonly endDateIso: string | null;
  readonly volume: BigNumber;
  readonly volume24hr: BigNumber;
  readonly liquidity: BigNumber;
  readonly metricsAvailable: boolean;
  readonly negRisk: boolean;
  readonly tags: readonly string[];
  readonly seriesSlug: string | null;
  readonly seriesId: string | null;
  readonly commentCount: number;
  readonly seriesCommentCount: number | null;
  readonly isResolved: boolean;
  readonly isNew: boolean;
  readonly createdAtIso: string | null;
  readonly live: boolean;
  readonly ended: boolean;
  readonly startTimeIso: string | null;
  readonly teams: readonly PredictionEventTeam[];
  readonly score: string | null;
  readonly period: string | null;
  readonly markets: readonly PredictionMarket[];

  constructor(fields: PredictionEventFields) {
    this.id = fields.id;
    this.slug = fields.slug;
    this.title = fields.title;
    this.imageUrl = fields.imageUrl;
    this.endDateIso = fields.endDateIso;
    this.volume = safeBN(fields.volume);
    this.volume24hr = safeBN(fields.volume24hr);
    this.liquidity = safeBN(fields.liquidity);
    this.metricsAvailable = fields.metricsAvailable ?? true;
    this.negRisk = fields.negRisk;
    this.tags = fields.tags ?? [];
    this.seriesSlug = fields.seriesSlug ?? null;
    this.seriesId = fields.seriesId ?? null;
    this.commentCount = fields.commentCount ?? 0;
    this.seriesCommentCount = fields.seriesCommentCount ?? null;
    this.isResolved = fields.isResolved ?? false;
    this.isNew = fields.isNew ?? false;
    this.createdAtIso = fields.createdAtIso ?? null;
    this.live = fields.live ?? false;
    this.ended = fields.ended ?? false;
    this.startTimeIso = fields.startTimeIso ?? null;
    this.teams = fields.teams ?? [];
    this.score = fields.score ?? null;
    this.period = fields.period ?? null;
    this.markets = fields.markets;
  }

  /**
   * 按 `markets` 形态分流：
   * - `binary` = 1 个 market 且 isYesNo；
   * - `multi` = ≥2 且**所有** market isYesNo；
   * - `unsupported` = 其余（含任意非-Yes/No market 的异构体育/电竞事件、空 markets、某 market 非二元）。
   */
  get kind(): PredictionEventKind {
    const markets = this.markets;
    if (markets.length === 0) return "unsupported";
    if (markets.length === 1) return markets[0]!.isYesNo ? "binary" : "unsupported";
    return markets.every((m) => m.isYesNo) ? "multi" : "unsupported";
  }

  /** 二元事件唯一那个 market；非 binary → null。 */
  get binaryMarket(): PredictionMarket | null {
    return this.kind === "binary" ? this.markets[0]! : null;
  }

  /**
   * 该 event 是否携带某个 tag slug（facet 过滤 / 计数的基元）。
   *
   * 🔴 **大小写不敏感**——这是对上游一处实测不一致的归一，不是宽松：Gamma 的 **event 内嵌 tag slug 与该
   * tag 的 canonical slug 大小写会不一致**（实测 `GET /tags/slug/global-rates` 回 `"slug":"global-rates"`，
   * 而挂着它的 event 内嵌的却是 `"Global-Rates"`）。上游查询按 tag **身份**匹配 ⇒ `tag_slug=global-rates`
   * 照样返 30 行；而这里若做字符串全等就**一条都不认**。
   *
   * 症状纯静默：`economics` 面的 `global-rates` 档侧栏显 0、网格空白，没有任何红灯（票 10 的全档双跑
   * 对拍 0 容差闸抓到的：服务端 30 / 本地 0）。
   *
   * ⚠️ **归一只能放在这里，不能放在 `mapTagSlugs` 里把整个 `tags` 数组小写掉**：crypto 分类法的
   * canonical slug 本身就是大写的（`CRYPTO_CADENCE_SLUGS` 的 `5M` / `15M` / `1H`），全量小写会把整个
   * crypto 面的 cadence 档打掉。
   */
  hasTag(slug: string): boolean {
    const target = slug.toLowerCase();
    return this.tags.some((tag) => tag.toLowerCase() === target);
  }

  /**
   * cadence facet 派生：命中 `CRYPTO_CADENCE_SLUGS` 的**首个**（按 canonical 短→长顺序），无命中 → null。
   * **多命中取最短窗口**（罕见——同一 event 一般只带一个 cadence tag；取最细档最保守）。
   */
  get cadence(): CryptoCadence | null {
    return CRYPTO_CADENCE_SLUGS.find((slug) => this.hasTag(slug)) ?? null;
  }

  /** coin facet 派生：命中 `CRYPTO_COIN_SLUGS` 的首个（canonical 顺序），无命中 → null。 */
  get coin(): CryptoCoin | null {
    return CRYPTO_COIN_SLUGS.find((slug) => this.hasTag(slug)) ?? null;
  }

  /**
   * **标的资产**派生（canonical key，ADR-0079）：走 `resolveCryptoAsset` 三级链 tag → slug → seriesSlug。
   * 认不出 → null。curated 排序（`cryptoSurface`）与 ticker 标题共用它——单一真相源。
   */
  get asset(): string | null {
    return resolveCryptoAsset(this.tags, this.slug, this.seriesSlug);
  }

  /**
   * 资产 **ticker** 派生（拼 updown 简洁标题的零件，票 16）：`asset` 名册项的 ticker；认不出 → null
   * （壳回退冗长原始 title）。
   *
   * ⚠️ 本 getter 曾**只认 coin tag**，而 HYPE 的 updown 事件实测不带任何 coin tag → 返 null → 卡片退回
   * `"Hyperliquid Up or Down - July 20, 10:20AM-10:25AM"` 这种长标题（ADR-0079）。改走三级链后由
   * seriesSlug 兜底认出。
   */
  get coinTicker(): string | null {
    const key = this.asset;
    return CRYPTO_ASSETS.find((a) => a.key === key)?.ticker ?? null;
  }

  /**
   * market-type facet 派生：命中 `CRYPTO_MARKET_TYPE_SLUGS` 的首个（canonical 顺序），无命中 → null。
   * 卡片据此选形态（`up-or-down` → updown 卡变体，票 07）。
   */
  get marketType(): CryptoMarketType | null {
    return CRYPTO_MARKET_TYPE_SLUGS.find((slug) => this.hasTag(slug)) ?? null;
  }
}
