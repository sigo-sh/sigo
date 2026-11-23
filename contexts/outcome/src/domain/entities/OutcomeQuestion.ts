import BigNumber from "bignumber.js";

import type { OutcomeCategory } from "../metadata/outcomeCategory";
import type { OutcomeSettlementDetails } from "../metadata/outcomeSettlementDetails";
import type { OutcomeSideMetadata } from "../value-objects/OutcomeSide";

/**
 * Outcomes browse 图标的协议身份；壳只负责把身份映射为平台图像/兜底色，不猜标的或分类
 * （SIGLA-1357）。`crypto` 覆盖 recurring underlying 与 venue 模板市场的 hlPerp 标的（含
 * `xyz:` 等 HIP-3 dex 前缀，已去除 HL 的 `k` 倍数前缀）；`category` 覆盖官方分类默认图白名单
 * （economics / sports 的 basketball·football）；都判不出时壳按 `hash` 种子选兜底实心圆色。
 */
export type OutcomeIconIdentity =
  | { readonly kind: "crypto"; readonly symbol: string }
  | {
      readonly kind: "category";
      readonly category: "economics" | "sports";
      readonly subCategory: string | undefined;
    }
  | { readonly kind: "hash"; readonly seed: string };

/** 单个标的（outcome）在选择器里展示所需的字段 */
export interface OutcomeSlot {
  /** outcome ID，如 10236 */
  readonly outcomeId: number;
  /** 标的名称，如 "Belgium" */
  readonly name: string;
  /** Yes 边的 coin，如 "#102360"（outcomeId × 10 + 0） */
  readonly yesCoin: string;
  /** Yes 侧 asset ctx 的 markPx → 展示概率，0~1；缺该侧 ctx 则 undefined。 */
  readonly yesChance: BigNumber | undefined;
  /** No 侧独立的 markPx 概率；不从 Yes 补数，缺该侧 ctx 则 undefined。 */
  readonly noChance: BigNumber | undefined;
  /**
   * Yes 边过去 24h quote volume；实时市场数据已到而该 coin 缺失或无效的 asset context 归零，
   * 实时数据**未到**（冷启仅 meta 已恢复）为 undefined——UI 画加载占位，不得当 0 用。
   */
  readonly volume24h: BigNumber | undefined;
  /** No 边过去 24h quote volume；选择器与交易页逐 slot 双侧合计使用，浏览卡 feed 不计入。语义同 `volume24h`。 */
  readonly noVolume24h: BigNumber | undefined;
  /**
   * 两侧 spotAssetCtx `markPx` 原值（与 `yesChance`/`noChance` 同源，outcome 价=概率）；
   * 供持仓 Entry/Mark Price · Position Value · PNL 估值（SIGLA-1449）。缺该侧 ctx 为 `undefined`。
   */
  readonly yesMarkPx?: string | undefined;
  readonly noMarkPx?: string | undefined;
  /**
   * 两侧 `allMids` 原值；供持仓行内平仓市价单的 IOC 滑点参考 mid，与上面的估值 `markPx` 解耦
   * （SIGLA-1449：Close All 的成交参考不随估值口径切换而变）。
   */
  readonly yesOrderMidPx?: string | undefined;
  readonly noOrderMidPx?: string | undefined;
  /** 报价币种（HL `outcomeMeta.outcomes[].quoteToken`，可为 USDC / USDH）。 */
  readonly quoteToken: string;
  /** HL outcome venue 原值；wire 缺失或为空字符串时不暴露。 */
  readonly venue?: string;
  /** binarySide ↔ sideSpecs label/token 的已验证关联；缺失侧必须降级且禁止交易。 */
  readonly sides?: ReadonlyArray<OutcomeSideMetadata>;
  /**
   * 两侧的 OutcomeSlug（下标 = binary side），与官方逐字一致（ADR-0162）。wire 不足以建 slug
   * 时缺省——该 slot 不可经 URL 进入。
   */
  readonly sideSlugs?: readonly [string, string];
}

/** SymbolSelector Outcome 列表的一行 = 一个问题（赛事） */
interface OutcomeBrowseMarketBase {
  /** 赛事名称，如 "World Cup: Belgium vs Egypt" */
  readonly name: string;
  /** 浏览分类（`resolveOutcomeCategory`，对齐官方 `/outcomes` 导航）；判不出归 `other`。 */
  readonly category: OutcomeCategory;
  /** HL description metadata 的二级分类；`N/A` / 缺失不暴露。 */
  readonly subCategory: string | undefined;
  /** 来自 recurring underlying 或官方 category metadata，禁止从展示标题猜测。 */
  readonly icon: OutcomeIconIdentity | undefined;
  /**
   * 市场级 **Venue**（CONTEXT.md §Venue）：question 取名下首个 active outcome 的 venue（同一
   * question 内恒一致，官方同取 `outcomeTokens[0]`），standalone 取自身。协议自发的 Recurring
   * 没有 venue → 缺省，不补默认值。
   */
  readonly venue?: string;
  /**
   * 结算时刻（epoch ms）。只取 recurring outcome 的 `expiry` metadata——官方定义为「合约结算的
   * 确切时刻」（contract-specifications#recurring-outcomes）；sports / economics 的
   * `resolutionDeadline` 等是截止期限、文档未定义语义，一律不折进来 → undefined。
   */
  readonly settlesAt?: number | undefined;
  /** Recurring 的结构化标的；只读 header 订其 perp mark，不从标题猜币种。 */
  readonly recurring?: { readonly underlying: string } | undefined;
  /**
   * 浏览搜索用的 wire description pipe metadata 取值（市场自身 + 名下各 active named outcome，
   * 去空白、保持 wire 顺序）。展示名不在这里——标题 / 结果名 / 两侧名由卡片投影补齐
   * （`OutcomeCard.searchTerms`，对齐官方 `/outcomes` 搜索口径，SIGLA-970 FINDINGS §4）。
   */
  readonly searchKeywords: ReadonlyArray<string>;
  /** ACL 归一化的整市场结算说明；事实不足时显式 unavailable。 */
  readonly settlementDetails: OutcomeSettlementDetails;
  /** 未结算的具体标的列表（从 namedOutcomes 过滤掉 settledNamedOutcomes） */
  readonly slots: ReadonlyArray<OutcomeSlot>;
  /**
   * 未平仓名义额（官方 CoinSelector outcome tab 的 `Open Interest` 列）。
   *
   * 口径见 `domain/calculators/outcomeOpenInterest`：逐侧 `circulatingSupply × markPx` 合计。
   * question 的腿集合含 **fallback 腿**——它不在 `slots` 里（`slots` 只留可交易的 named 腿），
   * 但官方把它算进 OI，漏算会系统性偏低。
   *
   * 实时市场数据未到（冷启仅 meta 已恢复）为 undefined——UI 画加载占位，不得当 0 用。
   */
  readonly openInterest: BigNumber | undefined;
  /**
   * 点击该行跳转的 coin（第一个 named outcome 的 Yes coin）
   * undefined 说明该问题暂无未结算标的（概率归 0）
   */
  readonly firstYesCoin: string | undefined;
}

export interface OutcomeQuestion extends OutcomeBrowseMarketBase {
  readonly identity: { readonly kind: "question"; readonly questionId: number };
  readonly questionId: number;
  /**
   * HL `outcomeMeta.questions[].fallbackOutcome`：未归入任何 named outcome 的残余腿，不可交易、
   * 不进 `slots`（持仓侧用它识别 fallback 腿并产出 `Fallback-Yes/No` 行，SIGLA-1450）。
   */
  readonly fallbackOutcomeId: number;
}

/** 不被任何 question 引用、直接由自身 sideSpecs 构成二元卡的 outcome。 */
export interface StandaloneOutcome extends OutcomeBrowseMarketBase {
  readonly identity: { readonly kind: "standalone"; readonly outcomeId: number };
  readonly outcomeId: number;
}

/** Outcomes browse 的一等市场：question 聚合或 standalone outcome。 */
export type OutcomeBrowseMarket = OutcomeQuestion | StandaloneOutcome;

/** coin 形状判据：`#` + 十进制数（Yes / No 两侧）；不碰 perp（`BTC` / `xyz:*`）与 spot（`@n` / `A/B`）。 */
export function isOutcomeCoin(coin: string): boolean {
  return /^#\d+$/.test(coin);
}

/** coin 编码：outcomeId → Yes coin 字符串（`#` + outcomeId × 10） */
export function outcomeYesCoin(outcomeId: number): string {
  return "#" + String(outcomeId * 10);
}

/** coin 编码：outcomeId → No coin 字符串（`#` + outcomeId × 10 + 1） */
export function outcomeNoCoin(outcomeId: number): string {
  return "#" + String(outcomeId * 10 + 1);
}

/** coin 解码：`#<10×outcomeId + side>` → outcomeId；非 outcome coin 返回 `undefined`。 */
export function outcomeIdOfCoin(coin: string): number | undefined {
  return isOutcomeCoin(coin) ? new BigNumber(coin.slice(1)).idiv(10).toNumber() : undefined;
}
