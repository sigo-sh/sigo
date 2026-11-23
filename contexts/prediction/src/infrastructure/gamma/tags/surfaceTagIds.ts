/**
 * surfaceTagIds —— **全部 9 个 registry 面**的 Gamma root tag id 表 + 它们**共用的一条 tag 条件构造**
 * （ADR-0084 **D7** 票 08 起、**D8** 票 09 扩到 union 三面、票 10 补齐 root-universe 四面并退役 `full-scan`）。
 *
 * 表分两支，与 `SurfaceSpec` 的判别式逐一对应：
 * - **union 面**（sports/esports/tech/culture/iran）：root tag 就是侧栏各档本身 ⇒ 一面一张 `档 slug → id` 表，
 *   `All` 用**重复 `tag_id` 表达并集 OR**（FINDINGS-U1 实测）。
 * - **root-universe 面**（politics/finance/economics/geopolitics）：root tag 只有**父**一个 ⇒ 表里只有一行
 *   `父 slug → 父 id`。父 id 有**两个**用处：`All` 的过滤条件，以及每个子档必带的 AND 段。
 *
 * 🔴 **id 全部是运行时实测所得，docs.polymarket.com 上无任何文档**（同 `cryptoTagIds.ts` /
 * `weatherTagIds.ts`）⇒ Gamma 改 id 会让我们**静默算错数**（不报错，只是某档变小 / `All` 变小）。
 * 哨兵 = `sportsNarrowQueryContract.live.test.ts`（sports/esports）+ `unionSurfaceNarrowQueryContract.live.test.ts`
 * （tech/culture/iran）+ `rootUniverseNarrowQueryContract.live.test.ts`（四个 root-universe 面），
 * `LIVE_GAMMA=1` 手动跑、**一次只跑一个文件**。
 *
 * ⚠️ **表里的 slug 必须与 registry 该面的 root tag 名册逐字一致**（`surfaceRootTags`）——两处会漂
 * （registry 随策展调整），故配单测「两表 key 集合相等」（`fetchSurface.test.ts`），漂了当场红。
 */
import { isAllFacet } from "../../../domain/calculators/browse/facetSurface";
import {
  isUnionSurface,
  type SurfaceKey,
} from "../../../domain/calculators/browse/predictionSurfaceRegistry";
import type { GammaQueryParams } from "../client/gammaQuery";

/**
 * sports 面 14 个联赛 root tag 的 id（2026-07-26 逐个 `GET /tags/slug/<slug>` 复核）。
 * ⚠️ 插入序即 URL 里 `tag_id` 的出现序——Gamma CDN 缓存键无视参数序（FINDINGS-U1），只影响可读性与断言。
 */
const SPORTS_ROOT_TAG_IDS = {
  "world-cup": 519,
  mlb: 100381,
  nba: 745,
  nfl: 450,
  nhl: 899,
  mls: 100100,
  ucl: 100977,
  tennis: 864,
  cricket: 517,
  ufc: 279,
  boxing: 683,
  golf: 100219,
  pickleball: 102471,
  lacrosse: 102393,
} as const;

/** esports 面 10 个游戏 root tag 的 id（2026-07-26 逐个复核；主 tag，弃小别名 cs2/lol/dota2）。 */
const ESPORTS_ROOT_TAG_IDS = {
  "counter-strike-2": 100780,
  "league-of-legends": 65,
  valorant: 101672,
  "dota-2": 102366,
  "mobile-legends-bang-bang": 102750,
  overwatch: 102753,
  "honor-of-kings": 102757,
  "rainbow-six-siege": 102755,
  "call-of-duty": 100230,
  "starcraft-2": 103064,
} as const;

/** tech 面 12 个 root tag 的 id（票 09，2026-07-26 逐个 `GET /tags/slug/` 现测全中）。 */
const TECH_ROOT_TAG_IDS = {
  ai: 439,
  "elon-musk": 282,
  "app-store": 970,
  spacex: 63,
  apple: 1097,
  science: 74,
  openai: 537,
  fda: 101489,
  microstrategy: 101473,
  "big-tech": 101999,
  tiktok: 530,
  "prediction-markets": 93,
} as const;

/** culture 面 14 个 root tag 的 id（票 09，2026-07-26 现测全中）。 */
const CULTURE_ROOT_TAG_IDS = {
  art: 1422,
  music: 100,
  celebrities: 286,
  awards: 18,
  mrbeast: 145,
  movies: 53,
  "taylor-swift": 595,
  "gta-vi": 102109,
  "tweets-markets": 972,
  youtube: 146,
  "reality-tv": 100339,
  aliens: 71,
  courts: 1628,
  eurovision: 1369,
} as const;

/**
 * iran 面 10 个 root tag 的 id（票 09，2026-07-26 现测全中）。
 * ⚠️ 这个面**不含父 `iran` tag**——它是 10 个 iran-邻近策展子 tag 的并集（借 geopolitics 的 `oil`/`lebanon`），
 * 单查父漏近一半（ADR-0077 D1）。
 */
const IRAN_ROOT_TAG_IDS = {
  "diplomacy-ceasefire": 104010,
  "trump-iran": 104039,
  "strait-of-hormuz": 262,
  "peace-deal": 415,
  negotiations: 453,
  oil: 309,
  "israel-x-iran": 104064,
  lebanon: 849,
  "iranian-leadership-regime": 104005,
  nuclear: 1289,
} as const;

/**
 * 四个 root-universe 面的**父** tag id（票 10，2026-07-27 逐个 `GET /tags/slug/` 现测）。
 * 每面只有一行——父就是该面的全部 root tag（`surfaceRootTags` 返回 `[父]`）。
 *
 * ⚠️ `economics` 面的父 gamma tag 是 **`economy`**（registry key ≠ 父 tag slug）——`SurfaceSpec` 的
 * `parent` 字段显式带着它，这张表照抄同一个 slug，别写成 `economics`（写错不会报错，只会 404 变 0 档）。
 */
const POLITICS_ROOT_TAG_IDS = { politics: 2 } as const;
const FINANCE_ROOT_TAG_IDS = { finance: 120 } as const;
const ECONOMICS_ROOT_TAG_IDS = { economy: 100328 } as const;
const GEOPOLITICS_ROOT_TAG_IDS = { geopolitics: 100265 } as const;

/**
 * 每个 registry 面 → 其 root tag `slug → id` 表。**`satisfies Record<SurfaceKey, …>` 是全覆盖**：
 * 加一个面却忘了给 id，这一行当场红（票 10 之前它是 `Partial<>`，因为那时还有面走 `full-scan` 不需要 id）。
 *
 * ⚠️ crypto / weather **不在这里**（bespoke 面，各有 `cryptoTagIds.ts` / `weatherTagIds.ts`，且 weather 的
 * 侧栏有 4 档根本不是 tag 查询，ADR-0084 D6）。
 */
const SURFACE_ROOT_TAG_IDS = {
  sports: SPORTS_ROOT_TAG_IDS,
  esports: ESPORTS_ROOT_TAG_IDS,
  tech: TECH_ROOT_TAG_IDS,
  culture: CULTURE_ROOT_TAG_IDS,
  iran: IRAN_ROOT_TAG_IDS,
  politics: POLITICS_ROOT_TAG_IDS,
  finance: FINANCE_ROOT_TAG_IDS,
  economics: ECONOMICS_ROOT_TAG_IDS,
  geopolitics: GEOPOLITICS_ROOT_TAG_IDS,
} as const satisfies Record<SurfaceKey, Readonly<Record<string, number>>>;

/** 某面的 root tag `slug → id` 表（契约哨兵用；取数只需下面两个）。 */
export function surfaceRootTagIds(key: SurfaceKey): Readonly<Record<string, number>> {
  return SURFACE_ROOT_TAG_IDS[key];
}

/**
 * 某面查询要传的 root tag id 列表（数组值 = 同名参数重复传，见 `GammaQueryParams`）。
 * union 面 = 全部档 id（重复传即 OR）；root-universe 面 = `[父 id]` 一个。
 */
export function surfaceTagIdList(key: SurfaceKey): readonly number[] {
  return Object.values(SURFACE_ROOT_TAG_IDS[key]);
}

/**
 * 某面某档（`all` 或某子档 slug）的 **tag 条件**——网格直查与侧栏计数**共用这一个**（ADR-0084 D8）。
 *
 * 两处各写一份就是「侧栏说 35、网格画出 98」那类不一致的来源，而这里的差别恰恰是会**静默算错**的
 * 那一种：
 * - **`All` 一律走 `tag_id`、不走 `tag_slug=<父>`**（D8 判据 3）：子档 AND 本来就需要父 id，`All` 用同一个
 *   id 来源 = 一张表一个真相，且抗上游 slug 改名。两者同值已实测（票 10：四面 `totalResults` 逐面相等）。
 * - **union 面子档裸 `tag_slug`**：桶 slug ∈ 并集条件 ⇒ 再 AND 上并集是**恒真 no-op**（实测 17/17 桶 1.00×）。
 * - 🔴 **root-universe 面子档必须 `tag_slug` × `tag_id=<父>` 两路 AND**：跨垂类污染实测 **1.01×–2.80×**
 *   （`finance/weekly` 98→35 被 BTC/ETH/SOL/XRP 串入、`politics/china` 42→20 被经济/科技面的中国事件串入）。
 *   **别为了形态统一把两支合并成一支。**
 */
export function surfaceTagQuery(key: SurfaceKey, facet: string | undefined): GammaQueryParams {
  // `facet === undefined` 单独写在前面（而非只靠 `isAllFacet`）是为了让 TS 把下面的 facet 收窄成 string。
  if (facet === undefined || isAllFacet(facet)) return { tag_id: surfaceTagIdList(key) };
  return isUnionSurface(key)
    ? { tag_slug: facet }
    : { tag_slug: facet, tag_id: surfaceTagIdList(key) };
}
