/**
 * weatherTagIds —— weather 面并集查询用的 Gamma **root tag id 表**（ADR-0084 weather 变体，票 07）。
 *
 * weather 的工作集 = 官网 Weather 科学伞下几个 vertical 的**并集**（ADR-0075 D2）。旧实现按 slug 逐个
 * `tag_slug` 翻页（6 发 × 每发多页），现改为**一发重复 `tag_id`**（实测重复 `tag_id` 就是 OR，
 * FINDINGS-U1）——要 id 就必须有这张表。
 *
 * 🔴 **两条 weather 专属实测事实**（`.scratch/prediction-perf/FINDINGS-surfaces.md` §A，票 07 复核）：
 * 1. 声明的 6 个 root tag 里 **`arctic-sea-ice` / `sea-ice` 在 Gamma 根本不存在**（`GET /tags/slug/<slug>`
 *    → 404）⇒ 旧路径每次白发两趟。**`tag_id` 只吃 id，死 slug 拿不到 id**，故它们在本表里没有位置。
 *    （好消息：不存在的 slug 是 fail-closed 返 0，不是返全库 ⇒ 那两趟是浪费不是污染。）
 * 2. 折叠成一发 OR 与旧的 N 发并集**是 event id 集合级相等**（票 06：217=217；票 07 复核：181=181，
 *    双向差集为空），不是「计数撞对」那种巧合。
 *
 * 🔴 **id 全部是运行时实测所得，docs.polymarket.com 上无任何文档**（同 `cryptoTagIds.ts`）⇒ Gamma 改 id
 * 会让我们**静默算错数**（不报错，只是 All 变小）。哨兵 = `weatherUnionQueryContract.live.test.ts`。
 */

/**
 * weather working set = 这 4 个 root tag 的**并集**（`tag_id` 重复传 = OR）。
 * `weather` 是主 root（含 daily-temperature 全量）；其余是官网 Weather 伞下的兄弟 vertical（疫情 / 气候）。
 *
 * ⚠️ **插入序即 URL 里 `tag_id` 的出现序**——Gamma CDN 的缓存键无视参数序（FINDINGS-U1），故这只影响
 * 可读性与测试断言，不影响命中。
 */
export const WEATHER_ROOT_TAG_IDS = {
  weather: 84,
  pandemics: 570,
  "climate-change": 102890,
  climate: 87,
} as const;

/** 并集查询要传的 tag id 列表（= 上表的值，顺序同上）。 */
export const WEATHER_ROOT_TAG_ID_LIST: readonly number[] = Object.values(WEATHER_ROOT_TAG_IDS);
