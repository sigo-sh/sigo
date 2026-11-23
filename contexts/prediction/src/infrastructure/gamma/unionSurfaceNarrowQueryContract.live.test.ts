/**
 * **Live 契约闸**：tech / culture / iran（union 三面）窄查询依赖的 Gamma 契约 + **全档双跑对拍**
 * （ADR-0084 **D8** / D3，票 09）。
 *
 * 为什么必须打真上游：`surfaceTagIds.ts` 里这 36 个 id 是**运行时实测**的（`GET /tags/slug/<slug>`），
 * docs.polymarket.com 上无任何文档。它们失效的方式是**静默的**——Gamma 换个 id，请求照样 200、mock 测试
 * 照样绿，症状只是「某档变小 / `All` 变小」。同理「重复 `tag_id` 是 OR」「`tag_slug` × `tag_id` 是 AND」
 * 全是实测契约。
 *
 * 🔴 **每条都写成反向断言**（ADR-0084 D3）：**Gamma 对未知参数静默忽略**（`bogus_param_xyz` 与裸查询同值）
 * ⇒「请求成功且回了 N 条」分不出「参数生效」与「参数被吞」。
 *
 * 断言：① 36 个 slug → id 仍是表里那些 ② **全 39 档（36 子档 + 3 个 `All`）双跑对拍**——旧路径（本文件
 * **自己爬**逐 `tag_slug` 并集 + 本地分桶，不依赖生产代码 ⇒ `full-scan` 退役后本闸照样成立）vs 新服务端
 * `totalResults`，**不等时该档重取一次再判**（去抖）③ 并集 OR 一发 == 逐 `tag_slug` 并集去重，**event id
 * 集合级双向差集**（票 06 只在 weather/iran 验过，tech/culture 首次）④ 网格页比**集合**不比计数。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test unionSurfaceNarrowQueryContract`
 */
import { describe, expect, it } from "vitest";

import { FACET_ALL } from "../../domain/calculators/browse/facetSurface";
import {
  surfaceFacetSlugs,
  type SurfaceKey,
} from "../../domain/calculators/browse/predictionSurfaceRegistry";
import {
  crawlKeyset,
  probeTagId,
  probeTotalResults,
  unionSearchParams,
  type ProbeEventLite,
} from "./client/gammaLiveProbe";
import { fetchSurfaceCounts, fetchSurfaceEvents } from "./fetch/fetchSurface";
import { surfaceRootTagIds, surfaceTagIdList } from "./tags/surfaceTagIds";

/** 票 09 的三个 union 面（sports/esports 的哨兵在 `sportsNarrowQueryContract.live.test.ts`）。 */
const SURFACES: readonly SurfaceKey[] = ["tech", "culture", "iran"];

interface PerTagCrawl {
  readonly byId: Map<string, ProbeEventLite>;
  readonly perTag: Record<string, number>;
}

/**
 * 每面只爬一次（本文件内共享）——三个面全爬一轮就有 36 个 tag、上百发请求，逐个测试各爬一遍纯属浪费。
 * ⚠️ 代价：同一面的多条断言看的是**同一个时刻的快照**（这正是要的：跨时快照才是抖动的来源）。
 */
const perTagCache = new Map<SurfaceKey, PerTagCrawl>();

async function crawlUnionPerTag(key: SurfaceKey): Promise<PerTagCrawl> {
  const cached = perTagCache.get(key);
  if (cached !== undefined) return cached;
  const byId = new Map<string, ProbeEventLite>();
  const perTag: Record<string, number> = {};
  for (const slug of surfaceFacetSlugs(key)) {
    const rows = await crawlKeyset(new URLSearchParams({ tag_slug: slug, closed: "false" }));
    perTag[slug] = rows.length;
    for (const row of rows) byId.set(row.id, row);
  }
  const crawl: PerTagCrawl = { byId, perTag };
  perTagCache.set(key, crawl);
  return crawl;
}

/**
 * 服务端某档计数，**带一次去抖重取**：先读一发，与本地快照不等则**同一档再读一发**再判。
 *
 * 票 08 的教训：跨多发采样的对拍会被实时抖动打破（`Σ 各档 == All` 实测 1190 vs 1192，15 发跨 ~13s），
 * 但**不许默认判成抖动**——公式接错会稳定地差同一个量，两读都不落在本地值上就是真错，报告里带上两次读数。
 */
async function assertServerCountMatches(
  label: string,
  search: URLSearchParams,
  expected: number,
): Promise<void> {
  const first = await probeTotalResults(search);
  if (first === expected) return;
  const second = await probeTotalResults(new URLSearchParams(search));
  expect(
    [first, second],
    `${label}：服务端两读 ${first}/${second} 都 ≠ 本地分桶 ${expected} —— 这不是抖动，是公式差了`,
  ).toContain(expected);
}

describe.skipIf(!process.env["LIVE_GAMMA"])("union 三面窄查询的 Gamma 契约（Live）", () => {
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

  it.each(SURFACES)(
    "🔴 %s：并集 OR 一发 == 逐 `tag_slug` 并集去重（**event id 集合级双向差集**，非计数撞对）",
    async (key) => {
      const { byId, perTag } = await crawlUnionPerTag(key);
      const orIds = new Set(
        (await crawlKeyset(unionSearchParams(surfaceTagIdList(key)))).map((e) => e.id),
      );

      expect(
        [...orIds].filter((id) => !byId.has(id)),
        "OR 多出来的行",
      ).toEqual([]);
      expect(
        [...byId.keys()].filter((id) => !orIds.has(id)),
        "OR 漏掉的行",
      ).toEqual([]);
      // 反向断言：`tag_id` 真的被当 OR —— 并集 ≥ 最大单档，且 < 全库（被静默吞就等于全库）。
      const biggestSingle = Math.max(...Object.values(perTag));
      expect(orIds.size).toBeGreaterThan(biggestSingle);
      expect(orIds.size).toBeLessThan(
        await probeTotalResults(new URLSearchParams({ closed: "false" })),
      );
    },
    300_000,
  );

  it.each(SURFACES)(
    "🔴 %s 全档双跑对拍（旧路径本地分桶 vs 新服务端 `totalResults`，不等则该档重取一次再判）",
    async (key) => {
      const { byId } = await crawlUnionPerTag(key);
      const working = [...byId.values()];

      // 各子档：本地 = 并集里挂该 slug 的行数；服务端 = 裸 `totalResults(tag_slug=<档>)`。
      for (const slug of surfaceFacetSlugs(key)) {
        const local = working.filter((e) => (e.tags ?? []).some((t) => t.slug === slug)).length;
        await assertServerCountMatches(
          `${key}/${slug}`,
          new URLSearchParams({ tag_slug: slug, closed: "false" }),
          local,
        );
      }

      // `All` 档：本地 = 并集去重条数；服务端 = 一发重复 `tag_id` OR 的 `totalResults`。
      await assertServerCountMatches(
        `${key}/all`,
        unionSearchParams(surfaceTagIdList(key)),
        working.length,
      );
    },
    600_000,
  );

  it.each(SURFACES)(
    "🔴 %s 侧栏计数走真上游跑一遍聚合：逐档 == 独立复算，且**无 `live` 档键**",
    async (key) => {
      const { facets } = await fetchSurfaceCounts(key);
      expect(Object.keys(facets).sort()).toEqual([FACET_ALL, ...surfaceFacetSlugs(key)].sort());
      expect(facets).not.toHaveProperty("live");

      // 独立复算（本文件自己发的请求，不共用实现的取数池）——**0 容差 + 一次去抖**，与全档对拍同一把尺：
      // 容差会把「公式差一点」和「两发之间开了一个盘」永久混同，而去抖能把它们分开（见 `assertServerCountMatches`）。
      for (const slug of surfaceFacetSlugs(key)) {
        await assertServerCountMatches(
          `${key}/${slug}（聚合出口 ${facets[slug]}）`,
          new URLSearchParams({ tag_slug: slug, closed: "false" }),
          facets[slug] ?? -1,
        );
      }
    },
    300_000,
  );

  it.each(SURFACES)(
    "🔴 %s 网格比**集合**不比计数：窄查询网格页 == 该档全量本地取成交量 top-20",
    async (key) => {
      const facet = surfaceFacetSlugs(key)[0]!;

      // 旧路径的等价物：该档全量爬回来，本地按 `volume24hr` 降序取一页（= `projectFacetSurface` 口径）。
      const all = await crawlKeyset(new URLSearchParams({ tag_slug: facet, closed: "false" }));
      const localTop = all
        .slice()
        .sort((a, b) => Number(b.volume24hr ?? 0) - Number(a.volume24hr ?? 0))
        .slice(0, 20)
        .map((e) => e.id);

      const page = await fetchSurfaceEvents(key, { facet });

      // ⚠️ 比**集合**（同一批成员），顺序由本地投影定、不依赖上游序。
      // ⚠️ 边界并列（第 20/21 名 `volume24hr` 相等）时两边可能各取一条 —— 真出现时不是 bug，重跑或换档确认。
      expect(new Set(page.events.map((e) => e.id))).toEqual(new Set(localTop));
      expect(page.total).toBe(all.length);
    },
    300_000,
  );

  it("🔴 反向断言：`tag_slug` / `tag_id` 都是真过滤器，而胡编参数被静默吞", async () => {
    const bare = await probeTotalResults(new URLSearchParams({ closed: "false" }));

    // `tag_slug` 生效 ⇒ 远小于裸值。
    const ai = await probeTotalResults(new URLSearchParams({ tag_slug: "ai", closed: "false" }));
    expect(ai).toBeLessThan(bare);

    // 🔴 union 面上 `tag_slug` × `tag_id` 的 AND **恒真**（桶 slug ∈ 并集条件）—— 这正是公式能省掉 AND 段
    // 的依据；哪天不再相等，说明 registry 的档名册里混进了不在并集条件里的 slug。
    const andSearch = unionSearchParams(surfaceTagIdList("tech"));
    andSearch.set("tag_slug", "ai");
    expect(await probeTotalResults(andSearch)).toBe(ai);

    // 对照组：真的被静默吞的参数长这样——与裸查询同值。
    expect(
      await probeTotalResults(new URLSearchParams({ closed: "false", bogus_param_xyz: "true" })),
    ).toBe(bare);
  }, 120_000);
});
