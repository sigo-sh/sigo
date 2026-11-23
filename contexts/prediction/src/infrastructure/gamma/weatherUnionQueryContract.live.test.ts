/**
 * **Live 契约闸**：weather 并集查询依赖的 Gamma 契约（ADR-0084 weather 变体 / D3，票 07）。
 *
 * 为什么必须打真上游：`WEATHER_ROOT_TAG_IDS` 那四个 id 是**运行时实测**的（`GET /tags/slug/<slug>`），
 * docs.polymarket.com 上无任何文档。它们失效的方式是**静默的**——Gamma 换个 id，`tag_id=84` 只是回更少
 * （甚至 0）行，请求照样 200、mock 测试照样绿，症状只是「weather 面 All 变小 / 某档空了」。
 *
 * 断言：① 四个 slug → id 仍是表里那四个 ② 重复 `tag_id` 是 **OR** 不是 AND（`tag_id` 一旦被当 AND 或被
 * 静默吞，并集会塌成单 tag 或整个宇宙）③ `/events/keyset` 认重复 `tag_id`，且**游标翻到底的去重条数 ==
 * `/events/pagination` 的 `totalResults``——这条正是「不许静默截断」那个失败模式的哨兵。
 *
 * 🔴 **②③ 写成反向断言**（ADR-0084 D3）：**Gamma 对未知参数静默忽略**（实测 `bogus_param_xyz` 与裸查询
 * 同值）⇒「请求成功且回了 N 条」分不出「参数生效」与「参数被吞」。故每条都对拍「带参 vs 不带参结果不同」。
 *
 * ⚠️ **不断言 `arctic-sea-ice` / `sea-ice` 仍是 404**：那两个死 slug 已从表里剔除（票 07），它们哪天在 Gamma
 * 出现是**策展变化**不是契约破裂——该由人重新对官网核 union 名册，不该由这道闸报红。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test weatherUnionQueryContract`
 */
import { describe, expect, it } from "vitest";

import { WEATHER_ROOT_TAG_ID_LIST, WEATHER_ROOT_TAG_IDS } from "./tags/weatherTagIds";

const GAMMA = "https://gamma-api.polymarket.com";

interface EventLite {
  readonly id: string;
  readonly slug: string;
  readonly title?: string;
  readonly tags?: readonly { readonly slug?: string }[];
}

async function fetchJson<T>(path: string, search: URLSearchParams): Promise<T> {
  const res = await fetch(`${GAMMA}${path}?${search.toString()}`);
  // 上游不可用 ≠ 契约变更 —— 说清楚，别让后来人把网络抖动当「Gamma 改了契约」（反之更糟）。
  expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
    true,
  );
  return (await res.json()) as T;
}

/** `/events/pagination` 的 `pagination.totalResults`（形状也一并钉住——它不在顶层）。 */
async function fetchTotalResults(search: URLSearchParams): Promise<number> {
  const body = await fetchJson<{ pagination?: { totalResults?: number } }>(
    "/events/pagination",
    search,
  );
  expect(typeof body.pagination?.totalResults, "totalResults 不在 `pagination` 下了").toBe(
    "number",
  );
  return body.pagination!.totalResults!;
}

/** 并集查询的基参（与 `fetchWeatherSurface` 的 `UNION_QUERY` 同口径：只有 `closed=false`）。 */
function unionSearch(tagIds: readonly number[]): URLSearchParams {
  const search = new URLSearchParams({ closed: "false" });
  for (const id of tagIds) search.append("tag_id", String(id));
  return search;
}

describe.skipIf(!process.env["LIVE_GAMMA"])("weather 并集查询的 Gamma 契约（Live）", () => {
  it("四个 root tag 的 slug → id 仍是硬编码表里那四个", async () => {
    for (const [slug, id] of Object.entries(WEATHER_ROOT_TAG_IDS)) {
      const res = await fetch(`${GAMMA}/tags/slug/${slug}`);
      expect(res.ok, `gamma HTTP ${res.status} for /tags/slug/${slug}`).toBe(true);
      const tag = (await res.json()) as { id?: number | string };
      expect(Number(tag.id), `root tag \`${slug}\` 的 id 变了 —— weather 并集会静默少算`).toBe(id);
    }
  }, 60_000);

  it("重复 `tag_id` 是 OR：并集 ≥ 任一单 tag，且 < 全库（既没被当 AND，也没被静默吞）", async () => {
    const union = await fetchTotalResults(unionSearch(WEATHER_ROOT_TAG_ID_LIST));
    expect(union).toBeGreaterThan(0);

    const singles = await Promise.all(
      WEATHER_ROOT_TAG_ID_LIST.map((id) => fetchTotalResults(unionSearch([id]))),
    );
    const biggest = Math.max(...singles);
    // OR ⇒ 并集覆盖每一个单 tag。若被当 AND，并集会**小于**最大的那个（交集）。
    expect(union).toBeGreaterThanOrEqual(biggest);
    // 反向断言：`tag_id` 确实在过滤 —— 被静默吞掉时并集 == 裸 `closed=false` 的整个宇宙（上万行）。
    const bare = await fetchTotalResults(new URLSearchParams({ closed: "false" }));
    expect(union).toBeLessThan(bare);
  }, 60_000);

  it("`/events/keyset` 认重复 `tag_id`，且游标翻到底的去重条数 == `totalResults`（不许静默截断）", async () => {
    const expected = await fetchTotalResults(unionSearch(WEATHER_ROOT_TAG_ID_LIST));
    expect(expected).toBeGreaterThan(5); // 小于每页行数就测不出翻页

    // 故意用**小页**（5 行）强制多页游标 —— 实现用 limit=100 时两页就到底，翻页那段跑不满。
    const ids = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const search = unionSearch(WEATHER_ROOT_TAG_ID_LIST);
      search.set("limit", "5");
      if (cursor !== null) search.set("after_cursor", cursor);
      const body = await fetchJson<{ events?: readonly EventLite[]; next_cursor?: string | null }>(
        "/events/keyset",
        search,
      );
      // 形状：游标端点回 `events` 而非裸数组（我们靠 `next_cursor` 判到底）。
      expect(Array.isArray(body.events), "keyset 不再回 `events` 数组").toBe(true);
      for (const event of body.events ?? []) ids.add(event.id);
      cursor = body.next_cursor ?? null;
      pages++;
    } while (cursor !== null && cursor !== "" && pages < 80);

    expect(pages).toBeGreaterThan(1); // 真的翻了页
    // 🔴 判据是**去重后条数 == 全库计数**：翻页少一行 = 侧栏少算一档，而少算是静默的。
    expect(ids.size).toBe(expected);
  }, 180_000);

  it("并集行带 `tags[].slug` 与 `title` —— 10 档计数全靠它们本地分桶", async () => {
    const search = unionSearch(WEATHER_ROOT_TAG_ID_LIST);
    search.set("limit", "100");
    const body = await fetchJson<{ events?: readonly EventLite[] }>("/events/keyset", search);
    const rows = body.events ?? [];
    expect(rows.length).toBeGreaterThan(0);
    // 🔴 少了这两个字段不会报错，症状是「All 正常、九档全 0」——id 集合那条闸看不见这种坏法。
    expect(rows.filter((e) => typeof e.title !== "string").map((e) => e.id)).toEqual([]);
    expect(rows.filter((e) => !(e.tags ?? []).some((t) => typeof t.slug === "string")).length).toBe(
      0,
    );
    // 反向断言：并集行里确实出现分桶要用的 tag（否则本地分桶恒 0 而闸照绿）。
    const slugs = new Set(rows.flatMap((e) => (e.tags ?? []).map((t) => t.slug)));
    expect(slugs.has("weather")).toBe(true);
    expect(slugs.has("highest-temperature")).toBe(true);
  }, 60_000);
});
