/**
 * eventCategory — **一级分类的 tag 名册**，外加两条问法：
 * - `categoryKeyForEvent`：这个 event 归哪一个分类（**互斥**，取优先序首个命中）——详情页分类徽标的
 *   数据源（ADR-0065 A-16.5）。
 * - `isEventInCategory`：这个 event 是不是某个分类**落地页**的成员（**非互斥**，一个 event 可同时属
 *   politics 与 geopolitics 两张面）——Hot topics 榜的成员判据（ADR-0086 D3）。
 *
 * 两条问法共用同一份名册、语义刻意不同：徽标只能印一个词，而「点这行会看到哪些市场」按各面自己的
 * 规则各收各的。壳只负责把返回的 key 换成 i18n label
 * （`pages/prediction/CLAUDE.md` 规则 1：分类归 `@sigla/prediction`，壳只留纯格式化与布局决策）。
 *
 * **口径复用**：9 个 facet 面直接问 `PREDICTION_SURFACE_REGISTRY`（`surfaceRootTags`）——那是它们工作集
 * 条件的单一事实源，且**已经封好 key ≠ tag slug 那个坑**（economics 的父 tag 是 `economy`、culture 是
 * `pop-culture`）。crypto/weather 是 bespoke 面、刻意不在注册表里，故各补一条**展示口径**在本文件。
 *
 * ⚠️ **本文件的 tag 名册是 slug 口径，不是取数口径**——取数走 `cryptoTagIds` / `weatherTagIds` 的
 * **tag id** 表（在 infrastructure 层，domain 依赖方向上够不着，也不该够得着）。两处若漂了，后果限于
 * 本文件这两条问法答偏（徽标标错一个字 / Hot topics 某行的数偏一点），**不会算错任何面的工作集**。
 */
import type { PredictionEvent } from "../../entities/PredictionEvent";
import { surfaceRootTags } from "./predictionSurfaceRegistry";

/**
 * 一级分类 key 的**判定顺序**——一个 event 常同时挂多个 root tag（实测官方 `Finance · Business`、
 * `Crypto · Bitcoin` 都是多 tag），故必须有确定的先后，否则同一事件的徽标会随 `tags[]` 顺序抖。
 *
 * 顺序镜像壳的一级导航条（`PREDICTION_CATEGORY_KEYS`）：导航条怎么排，事件就优先归哪个面——
 * 用户从哪个入口点进来，徽标就该说哪个词。
 */
const CATEGORY_PRIORITY = [
  "politics",
  "crypto",
  "economics",
  "finance",
  "tech",
  "sports",
  "esports",
  "culture",
  "iran",
  "geopolitics",
  "weather",
] as const;

export type EventCategoryKey = (typeof CATEGORY_PRIORITY)[number];

/**
 * 一级分类**全名册**（= 壳的 `PREDICTION_CATEGORY_KEYS` 在内核侧的镜像；顺序 = 判定优先序 = 导航序）。
 * 需要「逐个分类走一遍」的消费方（Hot topics 的候选目录，ADR-0086 D2）用它，别在外面再抄一份 11 元组。
 */
export const EVENT_CATEGORY_KEYS: readonly EventCategoryKey[] = CATEGORY_PRIORITY;

/**
 * 各分类的判定用 tag slug 名册。9 个 facet 面**转问注册表**（单一事实源，且已封好 key ≠ slug 的坑）；
 * crypto / weather 是 bespoke 面、不在注册表里，各写一条**展示归类**口径：
 *
 * - crypto：与 infra 的 `cryptoTagIds.CRYPTO_ROOT_TAG` 同值（domain 不跨层 import infra）。
 * - weather：官网 Weather 伞下四个 vertical，与 `weatherTagIds.WEATHER_ROOT_TAG_IDS` 的键同名。
 *
 * `Record<EventCategoryKey, …>` **穷尽打型** ⇒ 往 `CATEGORY_PRIORITY` 加一个分类却忘了给名册 = 编译错。
 */
const CATEGORY_TAGS: Record<EventCategoryKey, readonly string[]> = {
  politics: surfaceRootTags("politics"),
  crypto: ["crypto"],
  economics: surfaceRootTags("economics"),
  finance: surfaceRootTags("finance"),
  tech: surfaceRootTags("tech"),
  sports: surfaceRootTags("sports"),
  esports: surfaceRootTags("esports"),
  culture: surfaceRootTags("culture"),
  iran: surfaceRootTags("iran"),
  geopolitics: surfaceRootTags("geopolitics"),
  weather: ["weather", "pandemics", "climate-change", "climate"],
};

const CATEGORY_KEY_SET = new Set<string>(CATEGORY_PRIORITY);

/**
 * 这个字符串是不是一级分类 key？——Hot topics 的**落点归一化**用它（ADR-0086 D4）：facet 档 slug 若本身
 * 就是一级分类（今天只有 `iran`：既是一级分类、又是 geopolitics 的子档），落点归一到那张分类页，两个
 * 候选于是共用同一个 URL、由落点去重留下量高的那条；不归一就会出两行同名 Iran。
 */
export function isEventCategoryKey(value: string): value is EventCategoryKey {
  return CATEGORY_KEY_SET.has(value);
}

/**
 * event 的 tag slug 集合 → 一级分类 key；一个都没命中 → `null`（壳**不渲徽标**，不回落编造一个）。
 *
 * 多个命中取 `CATEGORY_PRIORITY` 里最靠前的那个。
 */
export function categoryKeyForTags(tags: readonly string[]): EventCategoryKey | null {
  if (tags.length === 0) return null;
  const owned = new Set(tags);
  return CATEGORY_PRIORITY.find((key) => CATEGORY_TAGS[key].some((tag) => owned.has(tag))) ?? null;
}

/** 同上，取 event 自身的 tag 名册。 */
export function categoryKeyForEvent(event: PredictionEvent): EventCategoryKey | null {
  return categoryKeyForTags(event.tags);
}

/**
 * 这个 event 是不是 `/prediction/<key>` 那张面的成员？——**该落地页自己的规则**（ADR-0086 D3）：
 * union 面认子 tag 并集里的任意一个、root-universe 面认父宇宙 tag、crypto/weather 认各自 bespoke
 * 根 tag。判据就是上面那份名册，所以「面上看到什么」与「行上印什么数」天然同源。
 *
 * 🔴 **与 `categoryKeyForEvent` 的互斥语义刻意不同**，也**不是**「事件带同名 tag」：裸 `sports` tag
 * 实测在 Trending 池里 39 件 / $24.42M，而 `/prediction/sports` 面按它自己的 14 个联赛 tag 只有
 * 11 件 / $1.51M——差 16 倍。拿同名 tag 当判据 = 用户点进去看到的东西与刚才那行对不上。
 */
export function isEventInCategory(key: EventCategoryKey, event: PredictionEvent): boolean {
  return CATEGORY_TAGS[key].some((tag) => event.hasTag(tag));
}
