/**
 * weatherTaxonomy — weather surface facet 的**分类学**（哪些 Gamma tag 组成工作集 + 每个子分类桶的谓词）。
 *
 * 平台中立的 Gamma 领域知识（domain 铁律 React-free）——**非**展示清单（labels / icons / 顺序 / 两层树是壳的
 * curated UI 关切，`weatherFacets.ts`，ADR-0049）。这里回答「这份并集里哪些事件属于 High Temp 桶」，壳回答
 * 「把 high-temperature 标成『High Temp』配温度计图标、嵌在 Temperature 父节点下」。
 *
 * **数据模型 = root tag 并集去重的客户端分桶**（findings/01 + 2026-07-19 live recon 坐实；ADR-0075 D2）：
 * - **working set = weather root tag 的并集去重**（≈181–228，随活跃集波动；= 官网 All）。取法与 tag id 表
 *   在 infra（`weatherTagIds.ts`，一发 `tag_id` OR；声明的 6 个里两个是 Gamma 不存在的死 tag，票 07）。
 * - **子分类 = 并集的客户端桶**（= crypto 同机制，唯一差别 working set 是 N-tag 并集）。
 *
 * **⚠️ 子分类桶彼此重叠、非 partition（2026-07-19 第二轮 live 差分诊断坐实——推翻初版「按标题分区」）**：
 * 官网 weather 子分类是**按 gamma tag 分桶**，而一条市场常挂多个 disaster tag ⇒ **同一市场落多桶**。铁证：
 * `Natural Disaster in 2026?` 同时挂 `hurricane`+`earthquake` tag → 官网 Hurricanes **与** Earthquakes 都显它；
 * 大盘 VEI 火山市场挂 `earthquake` tag + 标题含 "volcano" → 官网 Volcanoes **与** Earthquakes 都显它。故
 * Σ(各桶) > All（官网 Earthquakes 12 含那 2 飓风 + 2 火山）。**初版误设 partition（Σ=All）→ 用「按标题分区」
 * 避串味，反而漏掉「有 tag 无标题词」的市场**（Hurricanes 显 2 漏 `Natural Disaster`＝官网 3；Earthquakes 显
 * 7 漏交叉市场＝官网 12）——这正是本次修复。
 *
 * - **两类判据**（URL slug 是策展别名 ≠ gamma tag：`high-temperature`→tag `highest-temperature`，裸用 mockup
 *   的 `temperature` 单数返 0，同 crypto 假 slug 陷阱）：
 *   · **温度/降水/疫情 → 按 gamma tag**（tag 与官网分桶对得上、且不与灾害类交叉）。
 *   · **灾害类（龙卷/飓风/地震）→ 按 tag ∪ 标题关键词**（官网按 tag 分，但个别市场只带其一：`Natural
 *     Disaster` 挂 hurricane tag 无标题词、`How many Tornadoes 2026` 有标题词却漏挂 tornado tag）。取并集
 *     两头都不漏、精确复现官网成员。
 *   · **火山 → 只按标题关键词**（唯一例外）：`volcano` tag 被「污染」——它落在**具体山头**市场（Vesuvius/Etna，
 *     $32/$0）而官网 Volcanoes **不显**它们；官网 Volcanoes 显的大盘 VEI 市场反而**没挂 `volcano` tag**（挂
 *     `earthquake`），只能靠标题 "volcano" 命中。∴ 火山用 tag 会显错市场，必须只按标题。
 * - **`Global` = 余项近似**（in union 且不落任何具体叶子桶）——**非** gamma tag（`global` slug 返 0）。⚠️ 官网
 *   Global 其实也是**策展桶非纯余项**（它含交叉市场如那条飓风/火山、却剔除陨石/Blue Origin/具体山头火山等
 *   "orphan"），公开 gamma 无单一 tag 可复现 ⇒ 本余项近似会把那批 orphan 也扫进 Global（与官网 Global 成员
 *   有出入，~18 vs 官网 ~14）。**大佬已定案接受此近似**（诚实、内部自洽、不逐字节对官网；见 ADR-0075）——
 *   非 bug、勿再「修」成 curated 排除表或隐藏 orphan。
 *
 * 质量闸 = **内部自洽**（侧栏 count === 网格实际条数）+ **成员正确**（显官网那批 canonical 市场），**非**逐字节
 * 对齐官网某刻计数——官网分桶是专有 curation、公开 gamma 数据不可完全复现，且 count 随时间波动（ADR-0074 经验）。
 */
import type { PredictionEvent } from "../../entities/PredictionEvent";
import { projectFacetSurface, type FacetDef } from "./facetSurface";

/** 一个叶子桶的定义：facet slug（URL/计数键）+ 归属谓词（tag 类 vs 标题类，见文件头）。 */
interface LeafBucket {
  readonly slug: string;
  readonly matches: (event: PredictionEvent) => boolean;
}

/** gamma tag 谓词（温度/降水/疫情：tag 与官网分桶对得上）。任一 tag 命中即属该桶。 */
const byTag =
  (...tags: readonly string[]) =>
  (e: PredictionEvent) =>
    tags.some((tag) => e.hasTag(tag));

/**
 * 标题关键词谓词。大小写不敏感子串匹配（`"volcano"` 亦命中 `"volcanoes"`）；无标题事件不命中。
 */
const byTitle =
  (...keywords: readonly string[]) =>
  (e: PredictionEvent) => {
    const title = e.title.toLowerCase();
    return keywords.some((k) => title.includes(k));
  };

/**
 * tag ∪ 标题 谓词（灾害类）：官网按 gamma tag 分桶，但个别市场只带其一（`Natural Disaster` 挂 hurricane
 * tag 无标题词；`How many Tornadoes 2026` 有标题词却漏挂 tornado tag）——取并集两头都不漏。
 */
const byTagOrTitle =
  (tags: readonly string[], keywords: readonly string[]) => (e: PredictionEvent) =>
    byTag(...tags)(e) || byTitle(...keywords)(e);

/**
 * 叶子子分类桶（具体桶；`Temperature` 父节点 = high+low 并、不在此列）。**桶彼此重叠、非 partition**
 * （见文件头：一条市场可落多桶）。`Global` 余项近似 = in union 且不落这些叶子任一——故余项谓词从本表派生。
 */
const LEAF_BUCKETS: readonly LeafBucket[] = [
  { slug: "high-temperature", matches: byTag("highest-temperature") },
  { slug: "low-temperature", matches: byTag("lowest-temperature") },
  { slug: "precipitation", matches: byTag("precipitation") },
  // 灾害类（龙卷/飓风/地震）按 **tag ∪ 标题**（复数+单数 tag 皆认）：官网按 tag 分，但个别市场只带 tag 或
  // 只带标题词，取并集精确复现官网成员（且桶间按 tag 交叉重叠——同官网，非串味）。
  { slug: "tornadoes", matches: byTagOrTitle(["tornado", "tornadoes"], ["tornado"]) },
  { slug: "hurricanes", matches: byTagOrTitle(["hurricane", "hurricanes"], ["hurricane"]) },
  // quake 覆盖 earthquake/megaquake 标题；tag 侧再捞交叉市场（飓风/火山大盘挂 earthquake tag，同官网 12 条）。
  { slug: "earthquakes", matches: byTagOrTitle(["earthquake", "earthquakes"], ["quake"]) },
  // ⚠️ 火山**只按标题**（唯一例外）：`volcano` tag 被污染（落具体山头 Vesuvius/Etna，官网不显）；官网 Volcanoes
  // 显的大盘 VEI 市场没挂 volcano tag（挂 earthquake），只标题含 "volcano" ⇒ 用 tag 会显错市场，必须只按标题。
  { slug: "volcanoes", matches: byTitle("volcano") },
  { slug: "pandemics", matches: byTag("pandemics") },
];

/** 事件是否落**任一**具体叶子桶（`Global` 余项谓词的取反基准）。 */
function inAnyLeaf(event: PredictionEvent): boolean {
  return LEAF_BUCKETS.some((bucket) => bucket.matches(event));
}

/** `Temperature` 父桶 slug（展开成 High/Low 两子档；`/weather/temperature` = 温度并集档）。module-private。 */
const WEATHER_TEMPERATURE_FACET = "temperature";
/** `Global` 余项桶 slug（in union 且不落任何具体叶子桶）。module-private。 */
const WEATHER_GLOBAL_FACET = "global";

/**
 * weather 侧栏全档谓词（脊柱 `FacetDef` 形态）。含 `Temperature` 父（high∪low）、各叶子桶、`Global` 余项。
 * 顺序照官网侧栏（Temperature/Precip/Global/Tornadoes/Hurricanes/Earthquakes/Volcanoes/Pandemics）——
 * 仅影响计数遍历序，展示序/两层树由壳 `weatherFacets.ts` 定。
 *
 * 出模块只为 Hot topics 的 facet 候选目录（ADR-0086 D2 的「weather 档」那半）：判据统一成「有页可落」
 * ⇒ **父档 `Temperature` 与余项档 `Global` 一并参赛、不特判**（特判就是又一份人工名单；且它俩确实各有
 * 一张能落的页）。
 */
export const WEATHER_FACET_DEFS: readonly FacetDef[] = [
  { slug: WEATHER_TEMPERATURE_FACET, matches: byTag("highest-temperature", "lowest-temperature") },
  ...LEAF_BUCKETS.slice(0, 3).map((b) => ({ slug: b.slug, matches: b.matches })),
  { slug: WEATHER_GLOBAL_FACET, matches: (e: PredictionEvent) => !inAnyLeaf(e) },
  ...LEAF_BUCKETS.slice(3).map((b) => ({ slug: b.slug, matches: b.matches })),
];

export interface WeatherSurfaceQuery {
  /** 单选 facet slug（子分类）；`"all"`/省略 = 不过滤。 */
  readonly facet?: string;
}

/**
 * weather 工作集事件 → 侧栏计数 + 当前子分类过滤网格（= 通用脊柱投影，喂 weather 谓词表）。
 * weather 无类型第二维（crypto 才有类型 pill）——单维单选，直接过脊柱。
 */
export function projectWeatherSurface(
  events: readonly PredictionEvent[],
  query: WeatherSurfaceQuery = {},
) {
  return projectFacetSurface(events, WEATHER_FACET_DEFS, query.facet);
}
