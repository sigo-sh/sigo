/**
 * predictionSurfaceRegistry — 「纯浏览」facet 面的**数据驱动注册表**（ADR-0077 D2）。
 *
 * facet-surface 脊柱（`projectFacetSurface`/`fetchFacetSurface`/`useTagFacetSurface`/`FacetSidebar`，
 * ADR-0075）早在 tech 达成 rule-of-three。再加同形态面时，per-category 的 twin 胶水（每面约 9 文件）就是纯
 * 技术债——故把 per-category 差异**收成这份注册表的一条数据**（`SurfaceSpec`），配一套通用机器
 * （split server/API fetchers + hooks + worker routes / 壳 `<FacetBrowseSurface>`）。**加下一个
 * 纯浏览 category = 在此加 1 条 + recon。**
 *
 * **两种面形态，写成 `SurfaceSpec` 的判别式 `shape`**（ADR-0077 D1；判别联合化见 ADR-0084 D8）：
 * - **union**（tech/culture/iran/sports/esports）：`{shape:"union", tags}`——工作集 = 这批子 tag 的并集去重，
 *   每个 tag 同时是一个侧栏档，`All` = 并集 dedup（`union(tags)` helper）。
 * - **root-universe**（politics/finance/economics/geopolitics）：`{shape:"root-universe", parent, children}`
 *   ——工作集 = 父宇宙，`All` = 父宇宙 dedup，侧栏档是父的策展**子集** child tag（`rootUniverse()` helper）。
 *
 * **crypto/weather 不在此表**——它们是真 bespoke（crypto 类型 pill 二维 + live-collapse `select`；weather 两层树
 * + tag∪标题重叠桶 + `Global` 余项），保留各自 bespoke 管道。硬塞进本表 = 投机抽象（ADR-0077 D2）。
 *
 * 平台中立 domain 知识（React-free）——**非**展示清单（labels/icons/顺序归壳的 `surfaceFacets.ts`/`surfaceFacetCopy.ts`，
 * ADR-0049）。这里回答「这份工作集里哪些事件属于 `ai` 桶」，壳回答「把 `ai` 标成『AI』配芯片图标排第一」。
 */
import type { PredictionEvent } from "../../entities/PredictionEvent";
import { liveFacetDef } from "../game/liveGame";
import { projectFacetSurface, type FacetDef, type FacetSurfaceProjection } from "./facetSurface";

/**
 * **union 形态**：一批平级子 tag，既是工作集的并集条件、也逐个是侧栏档（tech/culture/iran/sports/esports）。
 * 取数上的直接后果：`tag_slug=<档>` 裸查即可——桶 slug ∈ 并集条件 ⇒ 再 AND 上并集是**恒真 no-op**
 * （ADR-0084 D8，实测 17/17 桶 1.00×）。
 */
export interface UnionSurfaceSpec {
  readonly shape: "union";
  readonly tags: readonly string[];
  /**
   * 是否在侧栏最前置一个 `Live` [[predicate facet]]（`live=true ∩ 时间窗` 的正在进行比赛，`isLiveGame`）——
   * sports/esports 用（ADR-0078 D2）。非 gamma tag、成员由谓词定，故不进档 slug 名册。缺省 false。
   * 它的候选集由独立的 `live=true` 窄查询供给（ADR-0084 D7）。
   */
  readonly liveFacet?: boolean;
}

/**
 * **root-universe 形态**：工作集 = 父 tag 宇宙，侧栏档是父的策展**子集** child tag
 * （politics/finance/economics/geopolitics）。父孤儿只落 `All`、无 Other 桶；子档可泄漏出父（计数按抓到的
 * 父宇宙算，内部自洽，ADR-0077 D3）。取数上的直接后果：子档必须 `tag_slug=<子> & tag_id=<父>` 两路 AND
 * ——**跨垂类污染实测 1.01×–2.80×**，AND 不可省（ADR-0084 D8）。
 */
export interface RootUniverseSurfaceSpec {
  readonly shape: "root-universe";
  /** 父 gamma tag slug——**可 ≠ registry key**（economics 面的父 tag 是 `economy`）。 */
  readonly parent: string;
  readonly children: readonly string[];
}

/**
 * 一个纯浏览 facet 面的分类学规格。**形态是判别式而非结构巧合**（ADR-0084 D8）：曾经它只由
 * `rootTags === facetSlugs` 隐式编码，而两支的取数公式差在「`tag_id` AND 段在不在」——那是会**静默算错数**
 * 的量级（union 面多带 AND 只是白搭一路参数；root-universe 面少带 AND 会把别的垂类的事件算进来）。写成
 * 判别联合后，「声明 union 却给了父 tag」这类非法态根本表达不出来。
 */
export type SurfaceSpec = UnionSurfaceSpec | RootUniverseSurfaceSpec;

/** union 形态（tech/culture/iran）。 */
const union = (tags: readonly string[]): UnionSurfaceSpec => ({ shape: "union", tags });

/**
 * union + 前置 `Live` 谓词档（sports/esports，ADR-0078）：工作集条件同 union；`Live` 档 = 过 `isLiveGame`
 * 谓词得出（`Live ⊂ 展示的 league/游戏`），非 tag。
 */
const unionWithLive = (tags: readonly string[]): UnionSurfaceSpec => ({
  shape: "union",
  tags,
  liveFacet: true,
});

/** root-universe 形态（politics/finance/economics/geopolitics）。 */
const rootUniverse = (parent: string, children: readonly string[]): RootUniverseSurfaceSpec => ({
  shape: "root-universe",
  parent,
  children,
});

/**
 * 纯浏览 facet 面注册表。key = URL path 段（`/prediction/<key>`）+ BFF `/api/prediction/v1/<key>` + 计数键空间。
 * 顺序无语义（侧栏顺序在壳 curated）。crypto/weather 刻意不在此（bespoke，见文件头）。
 */
export const PREDICTION_SURFACE_REGISTRY = {
  // union（承 ADR-0076；并集条件 === 侧栏档名册，每 event 必落 ≥1 桶、无余项桶）
  tech: union([
    "ai",
    "elon-musk",
    "app-store",
    "spacex",
    "apple",
    "science",
    "openai",
    "fda",
    "microstrategy",
    "big-tech",
    "tiktok",
    "prediction-markets",
  ]),
  culture: union([
    "art",
    "music",
    "celebrities",
    "awards",
    "mrbeast",
    "movies",
    "taylor-swift",
    "gta-vi",
    "tweets-markets",
    "youtube",
    "reality-tv",
    "aliens",
    "courts",
    "eurovision",
  ]),
  // root-universe（父 tag = All 宇宙；子档 = 父的策展子集，官网侧栏原样镜像；每 slug 已 curl 实测，ADR-0077 D3/D4）
  politics: rootUniverse("politics", [
    "trump",
    "trump-daily",
    "midterms",
    "global-elections",
    "primaries",
    "congress",
    "trump-cabinet",
    "courts",
    "epstein",
    "gov-shutdown",
    "la-mayor",
    "uk-elections",
    "german-elections",
    "french-elections",
    "us-presidential-election",
    "mayoral-elections",
    "south-korea",
    "japan",
    "china",
    "brazil",
    "canada",
    "venezuela",
    "turkey",
  ]),
  finance: rootUniverse("finance", [
    "daily",
    "weekly",
    "monthly",
    "stocks",
    "earnings",
    "indicies",
    "commodities",
    "forex",
    "privates",
    "acquisitions",
    "ipo",
    "fed-rates",
    "prediction-markets",
    "treasuries",
    "kpis",
  ]),
  // ⚠️ registry key = `economics`（= 现有 nav key / URL 段），父 gamma tag = `economy`（key ≠ parent tag）。
  economics: rootUniverse("economy", [
    "trade-war",
    "fed-rates",
    "inflation",
    "macro-indicators",
    "gdp",
    "global-rates",
    "taxes",
    "treasuries",
    "consumer",
    "housing",
    "labor",
  ]),
  geopolitics: rootUniverse("geopolitics", [
    "iran",
    "lebanon",
    "oil",
    "ukraine",
    "ukraine-map",
    "cuba",
    "venezuela",
    "middle-east",
    "gaza",
    "israel",
    "syria",
    "yemen",
    "turkey",
    "sudan",
    "china",
    "india-pakistan",
  ]),
  // ⚠️ iran 虽是顶栏一级 category 却是 **union**（非 root-universe）：父 `iran` tag 仅 96，`/iran` 页 All=193 是
  // 10 个 iran-邻近策展子 tag 之并集（借 geopolitics 的 `oil`/`lebanon`）。**不并父 `iran` tag**（父只是子档之一，
  // 单查父漏近一半）——形态由 recon 父/页面关系定、非导航层级（ADR-0077 D1）。别名多，每 slug 已 curl 实测（D4）。
  iran: union([
    "diplomacy-ceasefire",
    "trump-iran",
    "strait-of-hormuz",
    "peace-deal",
    "negotiations",
    "oil",
    "israel-x-iran",
    "lebanon",
    "iranian-leadership-regime",
    "nuclear",
  ]),
  // 降维 union + Live 档（ADR-0078，推翻 0077 D5）：工作集 = 10 游戏 tag 并集（主 tag，弃小别名 cs2/lol/dota2），
  // 绕开父 `esports`(688) 用 game tag 分别拉（翻页到底）；`Live` 档过 isLiveGame 得出。每 slug 已 curl 实测。
  esports: unionWithLive([
    "counter-strike-2",
    "league-of-legends",
    "valorant",
    "dota-2",
    "mobile-legends-bang-bang",
    "overwatch",
    "honor-of-kings",
    "rainbow-six-siege",
    "call-of-duty",
    "starcraft-2",
  ]),
  // 降维 union + Live 档（ADR-0078）：**具体联赛** tag 并集，**禁父 `sports`(2102>分页顶)/soccer 大类(2.7K)**——
  // 各联赛 curl 实测 bounded <2000（mlb202/mls207/ucl157/tennis219/nfl98…）。`Live` 档过 isLiveGame 得出（不用
  // `sports&live` 独立源——esports 事件也挂 sports tag，会泄漏进来）。策展快照照官网 /sports/live 侧栏、随赛季漂移可接受。
  sports: unionWithLive([
    "world-cup",
    "mlb",
    "nba",
    "nfl",
    "nhl",
    "mls",
    "ucl",
    "tennis",
    "cricket",
    "ufc",
    "boxing",
    "golf",
    "pickleball",
    "lacrosse",
  ]),
} satisfies Record<string, SurfaceSpec>;

/** 注册表的合法 key（= 纯浏览 facet 面的分类）。 */
export type SurfaceKey = keyof typeof PREDICTION_SURFACE_REGISTRY;

/** 某字符串是否为已注册的纯浏览面 key（非法 → 壳落 trending/兜底，worker 落 404）。 */
export function isSurfaceKey(value: string | undefined): value is SurfaceKey {
  return value !== undefined && value in PREDICTION_SURFACE_REGISTRY;
}

/**
 * 某面的**侧栏档 tag slug 名册**（每 slug 一个 `byTag` 桶）：union = 那批 tag 本身；root-universe = 父的策展
 * child tag。**不含 `Live` 谓词档**（非 gamma tag，由 `liveFacet` 另行前置）。
 */
export function surfaceFacetSlugs(key: SurfaceKey): readonly string[] {
  const spec = PREDICTION_SURFACE_REGISTRY[key];
  return spec.shape === "union" ? spec.tags : spec.children;
}

/**
 * 赛事（game）卡 footer 那格「联赛 / 项目」的**候选 slug 名册**（PRD D13）——= 有赛事盘那两个面
 * （esports / sports）的侧栏档，按固定面序拼成一条。
 *
 * 🔴 **名册转问 registry、不在这里另抄一份**：这一格印的名字与「点进去落到哪张档页」必须是同一批
 * slug，抄一份就会各自漂（同 hotTopics 那份候选目录的理由）。∴ 加一个联赛档 = 只改 registry 一处，
 * 这里与壳的 parity 闸自动跟上。
 */
export const GAME_LEAGUE_SLUGS: readonly string[] = [
  ...surfaceFacetSlugs("esports"),
  ...surfaceFacetSlugs("sports"),
];

/**
 * 这场赛事属于哪个联赛 / 项目？——名册里**首个命中**的 tag，一个都不命中 → null（壳据此不印这一格）。
 *
 * 🔴 定序取的是**名册序**不是 `event.tags` 的顺序：gamma tag 顺序不保证稳定，跟着它挑 = 同一场比赛
 * 两次响应可能印不同联赛（同 ADR-0086 D4「固定迭代序」那条的理由）。
 *
 * ⚠️ 刻意**不做成 `PredictionEvent` 的 getter**（那儿已有 `cadence`/`coinTicker` 几个同形态的「首个命中」
 * 派生）：原料是 registry 的档名册，entity 反过来 import registry 会把「哪些 tag 组成哪张面」这层策展
 * 知识倒灌进实体。
 */
export function resolveGameLeagueSlug(event: PredictionEvent): string | null {
  return GAME_LEAGUE_SLUGS.find((slug) => event.hasTag(slug)) ?? null;
}

/**
 * 某面**工作集并集条件的 tag slug 名册**：union = 那批 tag（∴ 与档名册逐字相同）；root-universe = `[父]`。
 *
 * ⚠️ **取数已不再直接用它**（`full-scan` 随 ADR-0084 D8 票 10 退役，取数只认 `surfaceTagIds` 的 id 表）。
 * 今天的调用方是「**id 表的 key 集必须与它逐字相等**」这条对齐闸（单测 + live 哨兵）——它是那张手工维护
 * 的 id 表与 registry 之间唯一的机器绑带，别因为「取数不用了」就删。
 */
export function surfaceRootTags(key: SurfaceKey): readonly string[] {
  const spec = PREDICTION_SURFACE_REGISTRY[key];
  return spec.shape === "union" ? spec.tags : [spec.parent];
}

/**
 * 某面是不是 **union** 形态（否则就是 root-universe——`SurfaceSpec` 只有这两支）。
 *
 * 取数侧唯一要问的形态问题就是它：union 面的子档裸 `tag_slug` 查即可（AND 恒真 no-op），root-universe
 * 面的子档必须 AND 上父 `tag_id`（污染实测 1.01×–2.80×，ADR-0084 D8）。**判别式只在本文件读**——
 * infra 层问形态一律走这个谓词，别在外面直接掏 `spec.shape`（同 `hasLiveFacet` 的先例）。
 */
export function isUnionSurface(key: SurfaceKey): boolean {
  return PREDICTION_SURFACE_REGISTRY[key].shape === "union";
}

/**
 * 这个 event 是不是 `/prediction/<key>/<facet>` 那张**档页**的成员？——Hot topics 的 facet 级成员判据
 * （ADR-0086 D3：**落地页自己的规则**，不是「带同名 tag」）。
 *
 * 🔴 **两支形态的判据不同，差的正是那道 AND**（同 ADR-0084 D8 取数侧的坑）：
 * - **union** 面：并集条件 ⊇ 档 slug ⇒ 带该 tag 即已在工作集里，再 AND 上并集是恒真 no-op。
 * - **root-universe** 面：工作集是**父宇宙** ⇒ 必须 AND 上父 tag。少了它，别的垂类里带同名子 tag 的事件
 *   会被算进来（实测跨垂类污染 1.01×–2.80×），行上的数就与点进去看到的对不上。
 *
 * `facet` 不校验是否在册——调用方（候选目录）本来就是从 `surfaceFacetSlugs` 生出来的；不在册的 slug
 * 自然一个都不命中。**不含 `Live` 谓词档**（它不是 tag、成员随时间变，`surfaceFacetSlugs` 也不含它）。
 */
export function isEventInSurfaceFacet(
  key: SurfaceKey,
  facet: string,
  event: PredictionEvent,
): boolean {
  const spec = PREDICTION_SURFACE_REGISTRY[key];
  return spec.shape === "union"
    ? event.hasTag(facet)
    : event.hasTag(spec.parent) && event.hasTag(facet);
}

/** 某面侧栏是否前置 `Live` [[predicate facet]]（仅 union 形态可能有；sports/esports）。 */
export function hasLiveFacet(key: SurfaceKey): boolean {
  const spec = PREDICTION_SURFACE_REGISTRY[key];
  return spec.shape === "union" && spec.liveFacet === true;
}

/** gamma tag 谓词（slug=tag identity，命中即属该桶）。 */
const byTag =
  (slug: string) =>
  (e: PredictionEvent): boolean =>
    e.hasTag(slug);

/**
 * 某面的侧栏全档谓词（脊柱 `FacetDef` 形态）= 档名册每 slug 一个 `byTag` 桶，`liveFacet` 面再前置一个
 * `Live` [[predicate facet]]（成员由 `isLiveGame(e, now)` 定，非 tag）。`now` 注入（liveFacet 面必需；
 * 无 liveFacet 时不评估、传值无害）。侧栏顺序 = Live（若有）→ 各 tag 档。
 */
export function surfaceFacetDefs(key: SurfaceKey, now: Date): readonly FacetDef[] {
  const tagDefs = surfaceFacetSlugs(key).map((slug) => ({ slug, matches: byTag(slug) }));
  return hasLiveFacet(key) ? [liveFacetDef(now), ...tagDefs] : tagDefs;
}

/**
 * 某面工作集事件 → 侧栏计数 + 当前单选 facet 过滤网格（= 通用脊柱投影，喂该面谓词表）。
 * 单维单选（无 crypto 类型 pill 二维、无 weather 两层树）——直接过脊柱。`now` 注入供 `Live` 谓词档
 * （sports/esports；无 liveFacet 面忽略）。
 */
export function projectSurface(
  key: SurfaceKey,
  events: readonly PredictionEvent[],
  facet: string | undefined,
  now: Date,
): FacetSurfaceProjection {
  return projectFacetSurface(events, surfaceFacetDefs(key, now), facet);
}
