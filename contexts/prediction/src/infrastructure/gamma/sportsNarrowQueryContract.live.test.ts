/**
 * **Live 契约闸**：sports / esports 窄查询依赖的 Gamma 契约（ADR-0084 D7 / D3，票 08）。
 *
 * 为什么必须打真上游：`surfaceTagIds.ts` 那 24 个 id 是**运行时实测**的（`GET /tags/slug/<slug>`），
 * docs.polymarket.com 上无任何文档；`live` 这个查询参同样没有文档。它们失效的方式是**静默的**——
 * Gamma 换个 id / 撤掉 `live` 参，请求照样 200、mock 测试照样绿，症状只是「Live 档空了 / All 变小」。
 *
 * 🔴 **每条都写成反向断言**（ADR-0084 D3）：**Gamma 对未知参数静默忽略**（本轮复核 `bogus_xyz=true`
 * 与裸查询同值 12714）⇒「请求成功且回了 N 条」分不出「参数生效」与「参数被吞」。
 *
 * 断言：① 24 个 slug → id 仍是表里那些 ② `live=true` 是真过滤器（三态：true/false 之和 ≠ 裸值）
 * ③ `/events/keyset` 同时认 `live` 与重复 `tag_id`，且与 `/events` 回同一批 id ④ **V4**：并集全量爬一遍，
 * 没有 `live===true` 的行落在 `live=true` 查询之外（`Live` 档「窄查询候选集 ⊇ 真值」的全部依据）
 * ⑤ 网格那条 `/events/pagination` 一发同时给行与 `totalResults`，且**与裸 `tag_slug` 计数逐档相等**
 * （union 面 AND 是恒真 no-op 的成员级验证）。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test sportsNarrowQueryContract`
 */
import { describe, expect, it } from "vitest";

import {
  surfaceFacetSlugs,
  type SurfaceKey,
} from "../../domain/calculators/browse/predictionSurfaceRegistry";
import { isLiveGame, LIVE_FACET_SLUG } from "../../domain/calculators/game/liveGame";
import {
  crawlKeyset,
  probeJson,
  probeTagId,
  probeTotalResults,
  unionSearchParams,
  type ProbeEventLite,
} from "./client/gammaLiveProbe";
import { fetchSurfaceCounts, fetchSurfaceEvents } from "./fetch/fetchSurface";
import type { GammaEventDto } from "./map/gammaDto";
import { mapGammaEvent } from "./map/mapGammaEvent";
import { surfaceRootTagIds, surfaceTagIdList } from "./tags/surfaceTagIds";

const SURFACES: readonly SurfaceKey[] = ["sports", "esports"];

describe.skipIf(!process.env["LIVE_GAMMA"])("sports/esports 窄查询的 Gamma 契约（Live）", () => {
  it.each(SURFACES)(
    "%s：每个 root tag 的 slug → id 仍是硬编码表里那个",
    async (key) => {
      for (const [slug, id] of Object.entries(surfaceRootTagIds(key))) {
        expect(await probeTagId(slug), `root tag \`${slug}\` 的 id 变了 —— 该面会静默少算`).toBe(
          id,
        );
      }
    },
    120_000,
  );

  it("🔴 `live=true` 是真过滤器、不是被静默吞的未知参（三态 + 胡编参数对照组）", async () => {
    const bare = new URLSearchParams({ closed: "false" });
    const bareTotal = await probeTotalResults(bare);

    const liveTrue = await probeTotalResults(
      new URLSearchParams({ closed: "false", live: "true" }),
    );
    const liveFalse = await probeTotalResults(
      new URLSearchParams({ closed: "false", live: "false" }),
    );
    // 生效 ⇒ 远小于裸值；且 true/false 两侧之和 ≠ 裸值（该字段是三态，绝大多数事件为空）。
    expect(liveTrue).toBeLessThan(bareTotal);
    expect(liveTrue + liveFalse).not.toBe(bareTotal);

    // 对照组：真的被静默吞的参数长这样——与裸查询同值。
    const bogus = await probeTotalResults(
      new URLSearchParams({ closed: "false", bogus_param_xyz: "true" }),
    );
    expect(bogus).toBe(bareTotal);
  }, 60_000);

  it.each(SURFACES)(
    "%s：`/events/keyset` 同时认 `live` 与重复 `tag_id`，与 `/events` 回同一批 id",
    async (key) => {
      const search = unionSearchParams(surfaceTagIdList(key));
      search.set("live", "true");

      const keysetIds = new Set((await crawlKeyset(search)).map((e) => e.id));
      const page = new URLSearchParams(search);
      page.set("limit", "100");
      const events = await probeJson<readonly ProbeEventLite[]>("/events", page);
      expect([...keysetIds].sort()).toEqual(events.map((e) => e.id).sort());

      // 反向断言两条：`live` 生效（候选集 ≪ 该面并集）+ `tag_id` 生效（候选集 ≤ 全库 live 集）。
      const unionTotal = await probeTotalResults(unionSearchParams(surfaceTagIdList(key)));
      const allLive = await probeTotalResults(
        new URLSearchParams({ closed: "false", live: "true" }),
      );
      expect(keysetIds.size).toBeLessThan(unionTotal);
      expect(keysetIds.size).toBeLessThanOrEqual(allLive);
    },
    180_000,
  );

  it.each(SURFACES)(
    "🔴 V4：%s 并集全量爬一遍，没有 `live===true` 的行落在 `live=true` 查询之外",
    async (key) => {
      const full = await crawlKeyset(unionSearchParams(surfaceTagIdList(key)));
      expect(full.length).toBeGreaterThan(100); // 真的翻了页

      // 🔴 顺带守「桶 slug ∈ 并集条件 ⇒ `tag_slug` × `tag_id` AND 是恒真 no-op」这条**单次快照**判据：
      // 并集里每一行都至少挂着一个侧栏档的 slug ⇒ 各档裸 `totalResults` 之和覆盖得住 All，侧栏公式因此
      // 可以省掉 AND 段。**成员级、无跨时比较**（Σ vs All 那种跨 15 发采样的对拍会被开/关盘抖动打破）。
      const facetSlugs = new Set<string>(surfaceFacetSlugs(key));
      const orphans = full
        .filter((e) => !(e.tags ?? []).some((t) => t.slug !== undefined && facetSlugs.has(t.slug)))
        .map((e) => e.id);
      expect(orphans, "并集里出现了不挂任何侧栏档 slug 的行 —— 裸 `totalResults` 会少算它").toEqual(
        [],
      );

      const liveSearch = unionSearchParams(surfaceTagIdList(key));
      liveSearch.set("live", "true");
      const candidateIds = new Set((await crawlKeyset(liveSearch)).map((e) => e.id));

      const missed = full
        .filter((e) => e.live === true && !candidateIds.has(e.id))
        .map((e) => e.id);
      // 这条是 `Live` 档「窄查询候选集 ⊇ 真值」的**全部**依据：漏一条 = 官网在播、我们不显。
      expect(missed, "`live=true` 不再是 `event.live===true` 的超集").toEqual([]);

      // 🔴 **双向差集**：真正要相等的不是「`live` 字段集」而是**过完谓词的 `Live` 档成员**——
      // 「全 union 本地过 `isLiveGame`」（旧路径的算法）与「候选集本地过 `isLiveGame`」（新路径）
      // 必须是同一批 event id。只查一个方向会漏掉「新路径多出一条」这种反向坏法。
      const now = new Date();
      const liveIdsIn = (rows: readonly ProbeEventLite[]): Set<string> =>
        new Set(
          rows
            .map((row) => mapGammaEvent(row as GammaEventDto))
            .filter((event): event is NonNullable<typeof event> => event !== null)
            .filter((event) => isLiveGame(event, now))
            .map((event) => event.id),
        );
      const fromFull = liveIdsIn(full);
      const fromCandidates = liveIdsIn(await crawlKeyset(liveSearch));
      expect([...fromFull].filter((id) => !fromCandidates.has(id))).toEqual([]);
      expect([...fromCandidates].filter((id) => !fromFull.has(id))).toEqual([]);
    },
    300_000,
  );

  it.each(SURFACES)(
    "🔴 %s tag 档比**集合**不比计数：窄查询网格页 == 该 tag 全量本地取成交量 top-20",
    async (key) => {
      const facet = surfaceFacetSlugs(key)[0]!;

      // 旧路径的等价物：把该 tag 全量爬回来，本地按 `volume24hr` 降序取一页（= `projectFacetSurface` 口径）。
      const all = await crawlKeyset(new URLSearchParams({ tag_slug: facet, closed: "false" }));
      const localTop = all
        .slice()
        .sort((a, b) => Number(b.volume24hr ?? 0) - Number(a.volume24hr ?? 0))
        .slice(0, 20)
        .map((e) => e.id);

      const page = await fetchSurfaceEvents(key, { facet });

      // ⚠️ 比**集合**（两边同一批成员），顺序由本地投影定、不依赖上游序。
      expect(new Set(page.events.map((e) => e.id))).toEqual(new Set(localTop));
      expect(page.total).toBe(all.length);
    },
    180_000,
  );

  it.each(SURFACES)(
    "%s：网格那发 `/events/pagination` 一发给行 + `totalResults`，且逐档 == 裸 `tag_slug` 计数",
    async (key) => {
      const facetSlugs = surfaceFacetSlugs(key);
      const search = unionSearchParams(surfaceTagIdList(key));
      search.set("order", "volume24hr");
      search.set("ascending", "false");
      search.set("limit", "20");
      const body = await probeJson<{
        data?: readonly ProbeEventLite[];
        pagination?: { totalResults?: number };
      }>("/events/pagination", search);
      // 一发同时给两样东西——这正是网格改走 pagination 端点的理由。
      expect((body.data ?? []).length).toBeGreaterThan(0);
      const unionTotal = body.pagination?.totalResults ?? 0;
      expect(unionTotal).toBeGreaterThan((body.data ?? []).length);
      // 行里带分桶要用的 tag（缺了不报错，症状是「All 正常、各档全 0」）。
      const slugs = new Set((body.data ?? []).flatMap((e) => (e.tags ?? []).map((t) => t.slug)));
      expect(facetSlugs.some((slug) => slugs.has(slug))).toBe(true);

      // 反向断言：并集不是「整个宇宙」（`tag_id` 被静默吞的形态），也不是交集（被当 AND 的形态）。
      const bare = await probeTotalResults(new URLSearchParams({ closed: "false" }));
      expect(unionTotal).toBeLessThan(bare);
      const biggestSingle = Math.max(
        ...(await Promise.all(
          facetSlugs
            .slice(0, 3)
            .map((slug) =>
              probeTotalResults(new URLSearchParams({ tag_slug: slug, closed: "false" })),
            ),
        )),
      );
      expect(unionTotal).toBeGreaterThanOrEqual(biggestSingle);

      // ⚠️ **这里刻意不断言「Σ 各档 == All」**：那要把 15 个数字分 15 发采样，而这两个面的宇宙每秒都在
      // 开/关盘——实测同一轮里 Σ=1190 / All=1192（先采的 All），差值是采样窗口不是公式。
      // 「桶 slug ∈ 并集条件 ⇒ AND 恒真 no-op」这条改由下面那个**单次快照**的成员级断言守（无跨时比较）。
    },
    180_000,
  );

  it.each(SURFACES)(
    "🔴 %s 自洽性闸：打真上游跑一遍聚合，`Live` 档「侧栏计数 == 网格 total == 卡数」严格相等",
    async (key) => {
      const [live, counts] = await Promise.all([
        fetchSurfaceEvents(key, { facet: LIVE_FACET_SLUG }),
        fetchSurfaceCounts(key),
      ]);
      expect(counts.facets[LIVE_FACET_SLUG]).toBe(live.total);
      expect(live.events.length).toBe(live.total); // Live 档真值恒 ≤ 页大小（今天 3 行）

      // tag 档：侧栏与网格 total 是**同一条查询形状的两发** `totalResults` ⇒ 只差「两发之间新建/关闭的盘」。
      // 公式接错会差几十上百（本轮实测 mlb 163），故容差取小值即可分辨。
      const facet = surfaceFacetSlugs(key)[0]!;
      const tagPage = await fetchSurfaceEvents(key, { facet });
      expect(Math.abs((counts.facets[facet] ?? -1) - tagPage.total)).toBeLessThanOrEqual(2);
    },
    180_000,
  );
});
