/**
 * **Live 契约闸 = Window slug codec 的哨兵**（PRD D7b + Testing Decisions §契约，票 03）。
 *
 * 🔴 **这一层不是可选项**：codec 的失效方式是「gamma 返 0 条 ⇒ 那一格不渲染」——线上**不会红、
 * 不会报错**，用户只是少看见几个窗口。而 1H/daily 的日期文法在 2026-03 中旬**已经变过一次**
 * （旧代不带年份），epoch 三档的后缀含义也全靠实测。唯一能抓到下一次变更的就是真打上游的这一条。
 * 它红了 = 上游改了 slug 文法，**别当 flaky 静音**——去 findings/02 那张表核形态，改 codec。
 *
 * 断言四条（全部反向可判，不看「请求成功」这种不分真假的信号）：
 * ① 五档各一条：拿当前 live 窗当锚，codec 算出的 `-1` 兄弟窗**真能在 gamma 上取到**
 * ② 数组参上限仍是 100（101 → 422）——我们只用 25，留了 4× 余量，但上限一旦收紧要立刻知道
 * ③ 已结算 event 的 `outcomePrices` 形状仍是 `["1","0"]`/`["0","1"]`、`outcomes` 仍是 `["Up","Down"]`
 * ④ `umaResolutionStatuses` 分档断言（5M/15M/4h 恒 `[]`、1H/daily 恒 `["proposed"]`）——**两侧都断言**，
 *    防止哪天前者有值了有人拿它当胜负判据（D6：任何档都只读 `outcomePrices`）
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test seriesWindowsContract`
 */
import { describe, expect, it } from "vitest";

import {
  parseWindowSlug,
  projectWindowOutcome,
  windowSlugAt,
  type SeriesWindowCadence,
} from "../../domain/value-objects/seriesWindows";

const GAMMA = "https://gamma-api.polymarket.com/events";
/** 实测 tag id（`GET /tags/slug/crypto`）。 */
const CRYPTO_TAG_ID = 21;
/** 五档 × 它们的 uma 期望（D6：自动化结算的三档恒空，走 UMA 提案流程的两档恒 `["proposed"]`）。 */
const CADENCES: readonly { cadence: SeriesWindowCadence; umaEmpty: boolean }[] = [
  { cadence: "5M", umaEmpty: true },
  { cadence: "15M", umaEmpty: true },
  { cadence: "1H", umaEmpty: false },
  { cadence: "4h", umaEmpty: true },
  { cadence: "daily", umaEmpty: false },
];

interface EventLite {
  readonly slug: string;
  readonly endDate?: string | null;
  readonly closed?: boolean;
  readonly markets?: readonly {
    readonly outcomes?: string | null;
    readonly outcomePrices?: string | null;
    readonly umaResolutionStatuses?: string | null;
  }[];
}

async function gamma(search: URLSearchParams): Promise<readonly EventLite[]> {
  const res = await fetch(`${GAMMA}?${search.toString()}`);
  // 上游不可用 ≠ 契约变更——说清楚，别让后来人把网络抖动当「Polymarket 改了 slug 文法」（反之更糟）。
  expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
    true,
  );
  return (await res.json()) as readonly EventLite[];
}

/** 该 cadence 当前的 live up/down 窗（最早到期的未来窗）。 */
async function liveAnchor(cadence: SeriesWindowCadence): Promise<EventLite | null> {
  const now = new Date();
  const rows = await gamma(
    new URLSearchParams({
      tag_slug: cadence,
      tag_id: String(CRYPTO_TAG_ID),
      active: "true",
      closed: "false",
      end_date_min: now.toISOString(),
      order: "endDate",
      ascending: "true",
      limit: "100",
    }),
  );
  return rows.find((e) => e.slug.includes("updown") || e.slug.includes("up-or-down")) ?? null;
}

describe.skipIf(!process.env["LIVE_GAMMA"])("Window slug codec 的 Gamma 契约（Live）", () => {
  it.each(CADENCES)(
    "$cadence：codec 算出的 −1 兄弟窗真能在 gamma 上取到（codec 失效 = 静默少格子）",
    async ({ cadence }) => {
      const live = await liveAnchor(cadence);
      expect(live, `no live up/down window for ${cadence}`).not.toBeNull();

      const anchor = parseWindowSlug(live!.slug, cadence, Date.now());
      expect(anchor, `codec 解不开真实 slug ${live!.slug} —— 上游文法变了`).not.toBeNull();

      const previous = windowSlugAt(anchor!, -1);
      const rows = await gamma(new URLSearchParams({ slug: previous, limit: "1" }));
      expect(
        rows.map((e) => e.slug),
        `codec 生成的 ${previous} 在 gamma 上不存在`,
      ).toEqual([previous]);
    },
    30_000,
  );

  it("`?slug=` 数组参一发吃 100 个；101 → 422（我们只用 25，上限收紧要立刻知道）", async () => {
    const live = await liveAnchor("5M");
    const anchor = parseWindowSlug(live!.slug, "5M", Date.now())!;
    const slugs = Array.from({ length: 101 }, (_, i) => windowSlugAt(anchor, -i - 1));

    const hundred = new URLSearchParams();
    for (const slug of slugs.slice(0, 100)) hundred.append("slug", slug);
    const okRes = await fetch(`${GAMMA}?${hundred.toString()}`);
    expect(okRes.status).toBe(200);

    const overflow = new URLSearchParams();
    for (const slug of slugs) overflow.append("slug", slug);
    const overRes = await fetch(`${GAMMA}?${overflow.toString()}`);
    expect(overRes.status).toBe(422);
  }, 30_000);

  it.each(CADENCES)(
    "$cadence：已结算窗的 outcomes/outcomePrices 形状 + umaResolutionStatuses 分档",
    async ({ cadence, umaEmpty }) => {
      const live = await liveAnchor(cadence);
      const anchor = parseWindowSlug(live!.slug, cadence, Date.now())!;
      // 往回找一个真的已结算的窗（刚结束那个可能还没 resolve）。
      const search = new URLSearchParams();
      for (let k = -6; k <= -1; k += 1) search.append("slug", windowSlugAt(anchor, k));
      search.set("limit", "6");
      const rows = await gamma(search);
      const settled = rows.find((e) => e.closed === true);
      expect(settled, `${cadence} 往回 6 格里没有已结算窗`).toBeDefined();

      const market = settled!.markets?.[0];
      expect(JSON.parse(market?.outcomes ?? "[]")).toEqual(["Up", "Down"]);
      expect(JSON.parse(market?.outcomePrices ?? "[]")).toEqual(
        expect.arrayContaining([expect.stringMatching(/^[01]$/)]),
      );
      // 域层投影必须给出确定方向（双条件都满足）。
      expect(
        projectWindowOutcome({
          closed: true,
          outcomes: market?.outcomes,
          outcomePrices: market?.outcomePrices,
        }),
      ).toMatch(/^(up|down)$/);

      // 🔴 两侧都断言：`[]` 那三档哪天有值了要红，好让人知道「别拿它当判据」这条还得继续守。
      const uma: readonly string[] = JSON.parse(market?.umaResolutionStatuses ?? "[]");
      expect(uma.length === 0).toBe(umaEmpty);
    },
    30_000,
  );
});
