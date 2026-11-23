/**
 * **Live 契约闸**：politics / finance / economics / geopolitics（root-universe 四面）窄查询依赖的 Gamma
 * 契约 + **全档双跑对拍**（ADR-0084 **D8** / D3，票 10）。
 *
 * 为什么必须打真上游：`surfaceTagIds.ts` 里这 4 个父 id 是**运行时实测**的（`GET /tags/slug/<slug>`），
 * docs.polymarket.com 上无任何文档。它们失效的方式是**静默的**——Gamma 换个 id，请求照样 200、mock 测试
 * 照样绿，症状只是「每一档都变小 / `All` 变小」。**这一支比 union 面更脆**：union 面的 AND 段是恒真
 * no-op，父 id 错了只影响 `All`；root-universe 面**每一档都带着父 id**，父 id 错了 65 个子档一起错。
 *
 * 🔴 **每条都写成反向断言**（ADR-0084 D3）：**Gamma 对未知参数静默忽略**（`bogus_param_xyz` 与裸查询同值）
 * ⇒「请求成功且回了 N 条」分不出「参数生效」与「参数被吞」。这里的形态是：`tag_slug` × `tag_id` 两路 AND
 * 若被静默吞掉一路，计数会**变大**而不是报错（`finance/weekly` 实测 35 → 98）。
 *
 * 断言：① 4 个父 slug → id 仍是表里那些 ② **`tag_slug=<父>` == `tag_id=<父 id>`**（`All` 取法的判据，D8
 * 判据 3）③ **全 69 档（65 子档 + 4 个 `All`）双跑对拍**——旧路径（本文件**自己爬**父宇宙 + 本地按子 tag
 * 分桶，不依赖生产代码 ⇒ `full-scan` 退役后本闸照样成立）vs 新服务端两路 AND 的 `totalResults`，
 * **不等时该档重取一次再判**（去抖）④ **AND 段真的生效**：已知污染档上「带 AND < 裸查」⑤ 网格页比**集合**
 * 不比计数 ⑥ **同一 tag 跨面计数本就该不同**（`courts`：culture union 裸查 vs politics 带父 AND）。
 *
 * ⚠️ **62/65 个子档一个都不许抽样**：root-universe 污染倍数**逐桶不同、不可外推**（票 06 V1 明说）。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test rootUniverseNarrowQueryContract`
 * ⚠️ **三个 live 哨兵不能并跑**（vitest 默认文件级并行会把上游挤到超时，票 09 实测）——一次只跑一个文件。
 */
import { describe, expect, it } from "vitest";

import { FACET_ALL } from "../../domain/calculators/browse/facetSurface";
import {
  PREDICTION_SURFACE_REGISTRY,
  surfaceFacetSlugs,
  surfaceRootTags,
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

/** 票 10 的四个 root-universe 面。 */
const SURFACES: readonly SurfaceKey[] = ["politics", "finance", "economics", "geopolitics"];

/** 该面的父 gamma tag slug（⚠️ economics 的是 `economy`，≠ registry key）。 */
function parentSlug(key: SurfaceKey): string {
  return surfaceRootTags(key)[0]!;
}

/** 该面的父 tag id（表里只有一行 ⇒ 列表恒长 1）。 */
function parentTagId(key: SurfaceKey): number {
  return surfaceTagIdList(key)[0]!;
}

/** 某档的服务端查询参 = 生产公式的独立复写（`tag_slug` × `tag_id` 两路 AND；`All` 只有 `tag_id`）。 */
function facetSearch(key: SurfaceKey, facet: string): URLSearchParams {
  const search = unionSearchParams([parentTagId(key)]);
  if (facet !== FACET_ALL) search.set("tag_slug", facet);
  return search;
}

interface UniverseCrawl {
  /** 父宇宙全量行（按 id 去重）。 */
  readonly rows: readonly ProbeEventLite[];
  /** 子档 slug → 父宇宙里挂该 tag 的行数（= 旧 `full-scan` 本地分桶的口径）。 */
  readonly perFacet: Record<string, number>;
}

/**
 * 每面只爬一次父宇宙（本文件内共享）——politics 一面就是 15 页、跨若干秒，逐个测试各爬一遍纯属浪费。
 * ⚠️ 代价：同一面的多条断言看的是**同一个时刻的快照**（这正是要的：跨时快照才是抖动的来源）。
 */
const universeCache = new Map<SurfaceKey, UniverseCrawl>();

async function crawlUniverse(key: SurfaceKey): Promise<UniverseCrawl> {
  const cached = universeCache.get(key);
  if (cached !== undefined) return cached;
  // 旧路径的等价物，但用 keyset 而非已 sunset 的 offset 翻页（`offset>2000` 返 422，politics 已逼近）。
  const raw = await crawlKeyset(
    new URLSearchParams({ tag_slug: parentSlug(key), closed: "false" }),
  );
  const byId = new Map<string, ProbeEventLite>();
  for (const row of raw) byId.set(row.id, row);
  const rows = [...byId.values()];
  const perFacet: Record<string, number> = {};
  for (const slug of surfaceFacetSlugs(key)) {
    // 🔴 **大小写不敏感**：上游 event 内嵌的 tag slug 与该 tag 的 canonical slug 实测会不一致
    // （`GET /tags/slug/global-rates` 回 `global-rates`，event 内嵌 `Global-Rates`），而服务端查询按 tag
    // **身份**匹配。哨兵要复算的是「这一档实际有多少事件」这个语义，不是字符串全等 ⇒ 这里必须比身份。
    // （生产侧同一条归一在 `PredictionEvent.hasTag`；两边各自实现，才叫独立复算。）
    const target = slug.toLowerCase();
    perFacet[slug] = rows.filter((e) =>
      (e.tags ?? []).some((t) => (t.slug ?? "").toLowerCase() === target),
    ).length;
  }
  const crawl: UniverseCrawl = { rows, perFacet };
  universeCache.set(key, crawl);
  return crawl;
}

/**
 * 服务端某档计数，**带一次去抖重取**：先读一发，与本地快照不等则**同一档再读一发**再判。
 *
 * 票 08 的教训：跨多发采样的对拍会被实时抖动打破（politics 一面全量爬就要 15 发、跨若干秒 ⇒ 必然踩抖动），
 * 但**不许默认判成抖动**——公式接错会稳定地差同一个量，两读都不落在本地值上就是真错，报告里带上两次读数。
 * 🔴 **0 容差**：写 `±N` 会把「公式差一点」和「两发之间开了个盘」永久混同，而去抖能把它们分开。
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

describe.skipIf(!process.env["LIVE_GAMMA"])("root-universe 四面窄查询的 Gamma 契约（Live）", () => {
  it.each(SURFACES)(
    "%s：父 tag 的 slug → id 仍是硬编码表里那个（错了 65 个子档一起错）",
    async (key) => {
      const table = surfaceRootTagIds(key);
      // 判别联合的 `parent` 与 id 表的唯一 key 必须是同一个 slug（economics 的老坑：key ≠ parent）。
      expect(Object.keys(table)).toEqual([parentSlug(key)]);
      expect(
        await probeTagId(parentSlug(key)),
        `父 tag \`${parentSlug(key)}\` 的 id 变了 —— 该面每一档都会静默算错`,
      ).toBe(parentTagId(key));
    },
    120_000,
  );

  it.each(SURFACES)(
    "🔴 %s：`tag_slug=<父>` == `tag_id=<父 id>`（`All` 取 id 那条路的全部依据，D8 判据 3）",
    async (key) => {
      const bySlug = await probeTotalResults(
        new URLSearchParams({ tag_slug: parentSlug(key), closed: "false" }),
      );
      await assertServerCountMatches(
        `${key}/all（tag_slug=${parentSlug(key)} 读到 ${bySlug}）`,
        facetSearch(key, FACET_ALL),
        bySlug,
      );
    },
    120_000,
  );

  it.each(SURFACES)(
    "🔴 %s 全档双跑对拍（自爬父宇宙本地分桶 vs 服务端两路 AND，0 容差 + 不等则该档重取一次）",
    async (key) => {
      const { rows, perFacet } = await crawlUniverse(key);

      for (const slug of surfaceFacetSlugs(key)) {
        await assertServerCountMatches(
          `${key}/${slug}`,
          facetSearch(key, slug),
          perFacet[slug] ?? -1,
        );
      }

      // `All` 档：本地 = 父宇宙去重条数；服务端 = 一发 `tag_id=<父 id>`。
      await assertServerCountMatches(`${key}/all`, facetSearch(key, FACET_ALL), rows.length);
    },
    900_000,
  );

  it.each(SURFACES)(
    "🔴 %s 侧栏计数走真上游跑一遍聚合：逐档 == 独立复算，且**无 `live` 档键**",
    async (key) => {
      const { facets } = await fetchSurfaceCounts(key);
      expect(Object.keys(facets).sort()).toEqual([FACET_ALL, ...surfaceFacetSlugs(key)].sort());
      expect(facets).not.toHaveProperty("live");
      // 父 tag 本身不是子档键（父孤儿只落 `All`，ADR-0077 D3）。
      expect(facets).not.toHaveProperty(parentSlug(key));

      // 独立复算（本文件自己发的请求，不共用实现的取数池）——**0 容差 + 一次去抖**，与全档对拍同一把尺。
      for (const facet of [FACET_ALL, ...surfaceFacetSlugs(key)]) {
        await assertServerCountMatches(
          `${key}/${facet}（聚合出口 ${facets[facet]}）`,
          facetSearch(key, facet),
          facets[facet] ?? -1,
        );
      }
    },
    600_000,
  );

  it.each(SURFACES)(
    "🔴 %s 网格比**集合**不比计数：窄查询网格页 == 该档全量本地取成交量 top-20",
    async (key) => {
      const facet = surfaceFacetSlugs(key)[0]!;

      // 旧路径的等价物：该档（带 AND）全量爬回来，本地按 `volume24hr` 降序取一页（= `projectFacetSurface` 口径）。
      const all = await crawlKeyset(facetSearch(key, facet));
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

  it("🔴 反向断言：`tag_id=<父>` AND 段真的生效（已知污染档上「带 AND」严格小于「裸查」）", async () => {
    // 票 06 实测的两个污染档：`finance/weekly` 98→35（被 BTC/ETH/SOL/XRP 串入）、
    // `politics/china` 42→20（被经济/科技面的中国事件串入）。倍数会漂，**方向不会**。
    for (const [key, facet] of [
      ["finance", "weekly"],
      ["politics", "china"],
    ] as const) {
      const bare = await probeTotalResults(
        new URLSearchParams({ tag_slug: facet, closed: "false" }),
      );
      const anded = await probeTotalResults(facetSearch(key, facet));
      expect(
        anded,
        `${key}/${facet}：带 AND ${anded} 不小于裸查 ${bare} —— AND 段被静默吞了`,
      ).toBeLessThan(bare);
    }

    // 对照组：真的被静默吞的参数长这样——与裸查询同值。
    const bareAll = await probeTotalResults(new URLSearchParams({ closed: "false" }));
    expect(
      await probeTotalResults(new URLSearchParams({ closed: "false", bogus_param_xyz: "true" })),
    ).toBe(bareAll);
  }, 180_000);

  it("🔴 同一 tag 跨面计数**本就该不同**（缓存键含 surface key 才不串面）", async () => {
    // `courts` 在 culture 是 union 裸查、在 politics 还要 AND 上父 `tag_id=2`；`oil` 在 iran / geopolitics 同理。
    // 这两对若相等，说明某一面的 AND 段丢了（union 面本就不该有、root-universe 面本就不该少）。
    for (const [unionKey, rootKey, facet] of [
      ["culture", "politics", "courts"],
      ["iran", "geopolitics", "oil"],
    ] as const) {
      expect(surfaceFacetSlugs(unionKey)).toContain(facet);
      expect(surfaceFacetSlugs(rootKey)).toContain(facet);
      const onUnion = await probeTotalResults(
        new URLSearchParams({ tag_slug: facet, closed: "false" }),
      );
      const onRoot = await probeTotalResults(facetSearch(rootKey, facet));
      expect(
        onRoot,
        `${facet} 在 ${unionKey}(${onUnion}) 与 ${rootKey}(${onRoot}) 上相等 —— 某一面的 AND 段错了`,
      ).not.toBe(onUnion);
    }
  }, 180_000);

  it("形态判别：这四面在 registry 里确实是 root-universe（union 面不许混进本文件）", () => {
    for (const key of SURFACES) {
      expect(PREDICTION_SURFACE_REGISTRY[key].shape).toBe("root-universe");
    }
  });
});
