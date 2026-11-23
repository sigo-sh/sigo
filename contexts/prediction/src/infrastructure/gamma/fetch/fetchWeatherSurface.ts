/**
 * Weather surface full-set read —— bespoke 面的**服务端读聚合**（BFF 数据核，ADR-0075 + ADR-0084 weather 变体）。
 *
 * = 通用脊柱 `fetchFacetSurface`（ADR-0075 D1）的 **weather 实例**，注入 weather 的领域差异件——
 * ① working set = **一发 `tag_id` OR 并集**（`WEATHER_ROOT_TAG_IDS`，keyset 游标翻到底；脊柱按 event id
 * 去重，同一事件挂多个 union tag 只计一次）；② gamma 查询仅 `closed=false`（weather 无 crypto 的僵尸窗口
 * 问题，故不带 `active`/`end_date_min`）；③ 无 `select`（identity——weather 不做滚动 collapse）；
 * ④ `project` 绑 weather 单维单选 facet（无类型第二维）。
 *
 * 🔴 **侧栏 10 档计数全部本地算 —— 这是票 07 用实测数字拒掉「服务端计数」那半的结果**，不是没来得及做：
 * weather 有 5 档服务端根本算不对（`volcanoes` 纯标题、`tornadoes`/`hurricanes`/`earthquakes` tag ∪ 标题、
 * `global` 余项取反，而 Gamma 没有标题谓词 / NOT-title / 余项）⇒ **并集工作集无论如何都得拉**。既然它在手，
 * 剩下 5 档（`temperature`/`high-temperature`/`low-temperature`/`precipitation`/`pandemics`）改服务端就是
 * **纯加请求不减字节**。实测（2026-07-26，union 181 行）：
 *
 * | 方案 | 上游请求 | 字节 | 墙钟 |
 * |---|---:|---:|---:|
 * | 旧：6 × `tag_slug` offset 翻页（并行 30 发） | 30 | 7.66 MB | 24.0s |
 * | **本实现：一发 OR + keyset 翻到底，全档本地算** | **2** | **7.20 MB** | 12.7s（暖）/ 25.8s（冷） |
 * | 混合：本实现 + 5 档服务端 `/events/pagination` | 2 + 6 | +0.20 MB | +2.2s |
 *
 * 且那 5 档的服务端计数与本地逐档相等（181/122/104/18/5/14 = 6/6 命中）⇒ **多打 6 发换同一批数字**。
 * 反过来 `volcanoes` 用 `tag_id=495` 查回的 2 个成员与本地谓词认的 2 个**交集为 0**（票 06/07 两次实测）
 * ——服务端在那档上不是算慢是算错。`weatherTaxonomy` 那些谓词是 ADR-0075 D2 两轮订正换来的，别为「统一形态」动它。
 *
 * **BFF（边缘 Worker）与 dev vite 中间件共用同一函数**（ADR-0070 同构）——纯 I/O + domain 投影，零 React。
 * 判官 = docs.polymarket.com + 实况 `polymarket.com/weather`（Polymarket 例外，ADR-0065）。
 */
import { WEATHER_ROOT_TAG_ID_LIST } from "../tags/weatherTagIds";
import { GAMMA_PAGE_SIZE } from "./fetchEventsByKeyset";
import {
  fetchFacetSurfaceFullSet,
  type FacetSurfaceEventDto,
  type FacetSurfaceFullSetResponse,
  type FetchFacetSurfaceOptions,
  type NarrowQuery,
} from "./fetchFacetSurface";

/** 网格事件的线格式子集（= 通用脊柱 DTO；客户端经 `mapGammaEvent` 复原）。 */
export type WeatherSurfaceEventDto = FacetSurfaceEventDto;

/**
 * weather 工作集的**唯一一条查询**：4 个 root tag id 重复传（= OR 并集），keyset 游标翻到底。
 *
 * - **`completeness: "keyset"`**：这份工作集是**全部 10 档计数的唯一来源**（含余项档）——少一行就少算一档，
 *   而少算是**静默**的。「181 行两页装得下」是今天的观测不是契约 ⇒ 翻到底，撞页数上限即抛（脊柱行为）。
 * - **不传 `order`**：网格序由 `projectFacetSurface` 本地按 `volume24hr` 降序定（且我们取全集，上游序不影响
 *   结果）。少一对参数 = 少一组 URL 变体（缓存键更集中），也避开 crypto 踩过的「`volume24hr` 大量 null ⇒
 *   翻页键不稳」那一类。
 */
const UNION_QUERY: NarrowQuery = {
  params: { closed: false, tag_id: WEATHER_ROOT_TAG_ID_LIST },
  rows: GAMMA_PAGE_SIZE,
  completeness: "keyset",
};

/** BFF 一次返回：整份并集工作集（不过滤、不翻页、不带计数；= 通用脊柱全量响应）。 */
export type WeatherSurfaceFullSetResponse = FacetSurfaceFullSetResponse;

/**
 * 服务端聚合（**票 15 起是 weather 唯一的活路径**）：一发 `tag_id` OR 并集（keyset 翻到底 + 按 event id
 * 去重）→ 裁线格式**原样全回**。**不投影**——侧栏 10 档计数与当前档网格都由壳侧一次
 * `projectWeatherSurface` 本地算出。
 *
 * 为什么整份回而不是按 facet 回一页（票 15 实测）：
 * - 服务端**本来就把整份并集拉齐了**（10 档里 5 档服务端算不对，见文件头）再扔掉 90% 只回 20 条
 *   ⇒ 回全量的**服务端边际成本为 0**，多花的只有客户端下行（2026-07-27 实测 198 行 = 255,266 B gzip）。
 * - 瓶颈是 RTT 不是字节：实测暖命中（`x-sigla-cache: HIT`）也要 1.0s、冷 1.8~3.5s，而 11 个 facet
 *   各一个缓存键 × TTL 60s ⇒ 常态是 MISS。∴ 唯一真杠杆是让**切档不发请求**，不是让响应更小。
 * - 顺带根治侧栏计数闪动：计数不再随 facet 换 query key ⇒ 结构上不可能闪。
 *
 * 🔴 **别把这个形态外推到其余十面**：它成立的前提是「工作集必须整份拉 + 体量小」。tech 的并集是
 * 19.97 MB，整份下发是灾难——那些面继续走 `/…/events` + `/…/counts`（ADR-0084 D4/D7/D8）。
 */
export async function fetchWeatherSurfaceFullSet(
  options: Omit<FetchFacetSurfaceOptions, "offset" | "limit"> = {},
): Promise<WeatherSurfaceFullSetResponse> {
  return fetchFacetSurfaceFullSet({ source: { queries: () => [UNION_QUERY] } }, options);
}
