/**
 * hotTopics — Trending 落地页右侧 **Hot topics 栏**的派生（ADR-0086）。
 *
 * 「现在哪个**话题**最热」——把热门池按「有落地页的主题」聚成至多 6 行排行，每行 = 落点 + 池内 24h
 * 成交量 + 池内件数。React-free 纯函数、零 I/O：排序 / 去重 / 归属 / 剔零这些判据能用单测穷举，不必起浏览器。
 *
 * 四条容易被顺手写坏的判据，全在 ADR-0086 有对应 D 条：
 * - **D1 排序键 = 池内 `volume24hr` 求和**，**不仿官网热度**。官网同名栏的排序键是其私有信号（实测第
 *   3 名 $45.4K 排在第 4 名 $10.8M 之上），且其金额用公开 Gamma 复现不出（iran 实测 $13.8M vs 官网
 *   $22.4M）。⇒ **排序键与行上印的数是同一个量**，用户能自证、我们能单测。**别拿官网数字当验收标准。**
 * - **D3 成员判据 = 落地页自己的规则**（分类级 `isEventInCategory` / 档级 `isEventInSurfaceFacet`），
 *   🔴 **不是 `tags.includes(key)`**。
 * - **D4 落点唯一化**：同一落点 URL 只出一行（留量高的）；多面共有的 slug 按**固定迭代序取首个命中面**，
 *   🔴 刻意不按「池内量最大的面」——那会让同一 topic 的链接天天变（今天 economics、明天 finance）。
 * - **D5 全序**：量降序 → 件数降序 → 落点键字典序。并列若无兜底，同分两行会在两次响应之间换位
 *   （视觉上就是无故跳动）。
 *
 * **两个量都是「池内」口径**（`order=volume24hr` 那 100 条），与落地页上的数字**本就不相等**——那是
 * D6 用「零新请求」换来的、刻意接受的代价（CONTEXT.md §HotTopic）。
 */
import BigNumber from "bignumber.js";

import type { PredictionEvent } from "../../entities/PredictionEvent";
import { CRYPTO_COIN_SLUGS } from "../../value-objects/cryptoTaxonomy";
import {
  EVENT_CATEGORY_KEYS,
  isEventCategoryKey,
  isEventInCategory,
  type EventCategoryKey,
} from "./eventCategory";
import {
  isEventInSurfaceFacet,
  PREDICTION_SURFACE_REGISTRY,
  surfaceFacetSlugs,
  type SurfaceKey,
} from "./predictionSurfaceRegistry";
import { WEATHER_FACET_DEFS } from "./weatherTaxonomy";

/** 榜单行数上限（照稿）。 */
const HOT_TOPIC_LIMIT = 6;

/**
 * 一条 HotTopic 的**落点** = 它的 identity（CONTEXT.md §HotTopic）——不是 tag slug。两种粒度同台竞争
 * （ADR-0086 D2）：一级分类面 `/prediction/<面>` 与某面下的一个档 `/prediction/<面>/<档>`。
 *
 * 判别联合而非「`facet` 可选字段」：`{kind:"category", facet:"fed-rates"}` 这种非法态根本表达不出来。
 */
export type HotTopicDestination =
  | { readonly kind: "category"; readonly surface: EventCategoryKey }
  | { readonly kind: "facet"; readonly surface: EventCategoryKey; readonly facet: string };

/**
 * 一个参赛候选 = 落点 + 成员判据。**判据统一成「有页可落」**（ADR-0086 D2）——不人工二次策展，
 * 人工白名单会随 registry 漂移且没有机器闸能发现漂移。
 */
export interface HotTopicCandidate {
  readonly destination: HotTopicDestination;
  readonly matches: (event: PredictionEvent) => boolean;
}

/** 榜上一行：落点 + 池内 24h 量 + 池内件数。 */
export type HotTopic = HotTopicDestination & {
  /** 该落点全部成员事件的 `volume24hr` 之和（**池内**口径）。 */
  readonly volume24hr: BigNumber;
  /** 该落点在池内的成员事件数（件数数的是 event；壳文案叫它 markets，见 CONTEXT.md）。 */
  readonly eventCount: number;
};

/**
 * 落点的**稳定键** = 落点 URL 的路径尾段（`/prediction/` 之后那截）。两处认它：**落点去重**（D4）与
 * 全序排序的最后一道兜底（D5）。
 */
export function hotTopicKey(destination: HotTopicDestination): string {
  return destination.kind === "facet"
    ? `${destination.surface}/${destination.facet}`
    : destination.surface;
}

/**
 * **一级分类候选目录**（11 个，ADR-0086 D2 的分类级那半）：每个一级分类一条，成员判据 = 该面自己的
 * 规则。名册转问 `EVENT_CATEGORY_KEYS` ⇒ 加分类不必回来改这里。
 */
export const PREDICTION_CATEGORY_CANDIDATES: readonly HotTopicCandidate[] = EVENT_CATEGORY_KEYS.map(
  (surface) => ({
    destination: { kind: "category", surface },
    matches: (event: PredictionEvent) => isEventInCategory(surface, event),
  }),
);

/** facet 档候选的原料：哪个面的哪个档 + 该档页自己的成员判据。 */
interface FacetSource {
  readonly surface: EventCategoryKey;
  readonly slug: string;
  readonly matches: (event: PredictionEvent) => boolean;
}

/**
 * facet 档候选的**来源与固定迭代序**（= D4 归属定序的基准）：`PREDICTION_SURFACE_REGISTRY` 九个面按注册表
 * key 序 → crypto 资产档 → weather 档。
 *
 * 实测有 9 个 slug 同属两个面（`prediction-markets` tech/finance · `courts` culture/politics ·
 * `china`/`venezuela`/`turkey` politics/geopolitics · `fed-rates`/`treasuries` finance/economics ·
 * `lebanon`/`oil` geopolitics/iran），扩到 crypto 后还多一条 `microstrategy`（tech/crypto）——**一律取本序
 * 里首个命中的面**，单测逐条钉死。crypto 只取**资产档**（cadence `5M`/`daily` 那些是窗口不是话题，且
 * `daily`/`weekly`/`monthly` 与 finance 的档撞名）。
 */
function facetSources(): readonly FacetSource[] {
  const registry = (Object.keys(PREDICTION_SURFACE_REGISTRY) as SurfaceKey[]).flatMap((surface) =>
    surfaceFacetSlugs(surface).map((slug) => ({
      surface,
      slug,
      matches: (event: PredictionEvent) => isEventInSurfaceFacet(surface, slug, event),
    })),
  );
  // crypto/weather 是 bespoke 面（不在注册表里）：档页成员 = 该面工作集 ∩ 该档的桶谓词，两段都要，
  // 只取后半 = 又一次「同名 tag 当成员」的坑。
  const crypto = CRYPTO_COIN_SLUGS.map((slug) => ({
    surface: "crypto" as const,
    slug,
    matches: (event: PredictionEvent) => isEventInCategory("crypto", event) && event.hasTag(slug),
  }));
  const weather = WEATHER_FACET_DEFS.map((def) => ({
    surface: "weather" as const,
    slug: def.slug,
    matches: (event: PredictionEvent) => isEventInCategory("weather", event) && def.matches(event),
  }));
  return [...registry, ...crypto, ...weather];
}

/**
 * **facet 档候选目录**（ADR-0086 D2 的档级那半）。两道过滤，都是 D4 的「落点唯一化」：
 *
 * - 同一 slug 只留**首个命中面**那条（多面共有 slug 的归属定序，见 `facetSources`）。
 * - **slug 本身就是一级分类 key 的档整个不参赛**（今天只有 `iran`：既是一级分类、又是 geopolitics 的
 *   子档）。它该落的页 `/prediction/iran` 已经有一个候选了，而那个候选带的是**那张页自己的成员规则**
 *   （union 的 10 个 iran-邻近 tag）。
 *
 *   🔴 **这里刻意不是「把落点改写成分类页、再按量去重留高的」**：那样留下的可能是 `geopolitics ∩ iran`
 *   算出来的数，而 `/prediction/iran` 那张页**刻意不并父 `iran` tag**（registry 注释：「不并父 iran tag，
 *   父只是子档之一，单查父漏近一半」）⇒ 行上印的数会与点进去看到的东西对不上，正是 ADR 背景五
 *   「同名 ≠ 同集」那个坑，也直接违反 D3「成员判据 = 落地页自己的规则」。**落点一旦归一，成员规则必须
 *   跟着归一**——而归一后它与分类级那条逐字相同，于是这里的正解就是不生成它。
 */
export const PREDICTION_FACET_CANDIDATES: readonly HotTopicCandidate[] = (() => {
  const claimed = new Set<string>();
  const candidates: HotTopicCandidate[] = [];
  for (const source of facetSources()) {
    if (claimed.has(source.slug) || isEventCategoryKey(source.slug)) continue;
    claimed.add(source.slug);
    candidates.push({
      destination: { kind: "facet", surface: source.surface, facet: source.slug },
      matches: source.matches,
    });
  }
  return candidates;
})();

/**
 * **全量候选目录**：一级分类 + facet 档**同台按量竞争**，允许父子同现（ADR-0086 D2）。
 *
 * 为什么不只取分类级：上方导航条本来就摆着那 11 个入口，11 选 6 天天差不多，那栏会退化成「把导航条重排
 * 一遍」。为什么不只取 facet 级：实测今天前六里有四个是中东同一件事，会变成同义词堆。
 */
export const PREDICTION_HOT_TOPIC_CANDIDATES: readonly HotTopicCandidate[] = [
  ...PREDICTION_CATEGORY_CANDIDATES,
  ...PREDICTION_FACET_CANDIDATES,
];

/** 全序比较（量降序 → 件数降序 → 落点键字典序）；见文件头 D5。 */
function compareHotTopics(a: HotTopic, b: HotTopic): number {
  // `?? 0`：`comparedTo` 的返回类型带 null（仅 NaN 时），当并列处理即可——`safeBN` 已把非法输入归零。
  const byVolume = b.volume24hr.comparedTo(a.volume24hr) ?? 0;
  if (byVolume !== 0) return byVolume;
  if (a.eventCount !== b.eventCount) return b.eventCount - a.eventCount;
  const [keyA, keyB] = [hotTopicKey(a), hotTopicKey(b)];
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

/**
 * 热门池 + 候选目录 → 至多 6 条 HotTopic（量降序）。
 *
 * **量为 0 或件数为 0 的候选剔除**（D5）：榜尾一排 `$0` 既不是信息也不是入口。拿不到 / 全被剔完 ⇒
 * **空数组**（壳据此整栏不渲、横幅满宽），不是 null、不是占位行。
 *
 * **落点去重在截断之前**（D4）：先排序、同 URL 只留第一条（= 量高的那条），再取前 6——反过来会让重复
 * 行白占一个名额，榜上只剩 5 行。⚠️ 本仓今天喂进来的目录**构造上碰不出重复落点**（分类级 11 个互不相同、
 * 档级按 slug 全局去重且同名分类的档不参赛）；这一步守的是「落点 = identity」这条输出契约本身，对任何
 * 喂进来的 catalog 都成立——判据在函数签名上，不在某一份目录的构造细节上。
 */
export function projectHotTopics(
  events: readonly PredictionEvent[],
  catalog: readonly HotTopicCandidate[],
): readonly HotTopic[] {
  const ranked: HotTopic[] = [];
  for (const candidate of catalog) {
    let volume24hr = new BigNumber(0);
    let eventCount = 0;
    for (const event of events) {
      if (!candidate.matches(event)) continue;
      volume24hr = volume24hr.plus(event.volume24hr);
      eventCount += 1;
    }
    if (eventCount === 0 || volume24hr.isZero()) continue;
    ranked.push({ ...candidate.destination, volume24hr, eventCount });
  }
  ranked.sort(compareHotTopics);

  const seenKeys = new Set<string>();
  const unique = ranked.filter((topic) => {
    const key = hotTopicKey(topic);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  });
  return unique.slice(0, HOT_TOPIC_LIMIT);
}
