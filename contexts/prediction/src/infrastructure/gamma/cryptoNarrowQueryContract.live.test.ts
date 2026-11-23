/**
 * **Live 契约闸**：crypto 网格窄查询 + 侧栏计数公式依赖的 Gamma 契约（ADR-0084 D1/D2/D3）。
 *
 * 为什么必须打真上游：`tag_id` / `exclude_tag_id` 在 [docs.polymarket.com](https://docs.polymarket.com) 上
 * **全无文档**，纯实测发现（ADR-0084 雷 3）。而它们失效的方式是**静默的**——`tag_slug` × `tag_id` 那一路
 * AND 一旦不再 AND，crypto 网格就长出 TSLA / SPX 卡；`exclude_tag_id` 一旦不再逐个生效，选了 type 的网格就
 * 混进滚动窗口。两种都不报错、mock 测试全绿（本仓有「beta SDK 幽灵导出：typecheck 绿 + mock 绿而生产炸」
 * 的前科）。
 *
 * 断言：① `tag_slug` × `tag_id` 是 AND ② 重复 `exclude_tag_id` 逐个生效（⚠️ 逗号分隔**不行**，实测回
 * `422 invalid integer`）③ 滚动档 live 窗口全落在 `NARROW_MIN_ROWS` 行内（U4 那条「观测非保证」）
 * ④ `/events/pagination` 的 `pagination.totalResults` 存在、且**随 `tag_id`/`exclude_tag_id` 变**
 * ⑤ `/events/keyset` 同样认这两个参（选了 type 那条查询靠它翻到底）。
 *
 * 🔴 **④⑤ 必须写成反向断言**（ADR-0084 D3）：**Gamma 对未知参数静默忽略** ⇒「请求成功且回了 N 条」分不出
 * 「参数生效」与「参数被吞」。故每条都对拍「带参 vs 不带参结果不同」，而不是只看带参那一发的绝对值。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test cryptoNarrowQueryContract`
 */
import { describe, expect, it } from "vitest";

import { fetchCryptoSurfaceEvents } from "./fetch/fetchCryptoSurface";

const GAMMA = "https://gamma-api.polymarket.com/events";
/** 实测 tag id（`GET /tags/slug/<slug>`）：Crypto / 四个滚动 cadence。 */
const CRYPTO_TAG_ID = 21;
const ROLLING_TAG_IDS = [102892, 102467, 102175, 102531];

interface EventLite {
  readonly id: string;
  readonly slug: string;
  readonly endDate?: string | null;
  readonly tags?: readonly { readonly slug?: string }[];
}

async function fetchEvents(search: URLSearchParams): Promise<readonly EventLite[]> {
  const res = await fetch(`${GAMMA}?${search.toString()}`);
  // 上游不可用 ≠ 契约变更 —— 说清楚，别让后来人把网络抖动当「Gamma 改了契约」（反之更糟）。
  expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
    true,
  );
  return (await res.json()) as readonly EventLite[];
}

/** 公共时间过滤（剔僵尸窗口）+ 排序，与 `fetchCryptoSurface` 的窄查询同参。 */
function liveSearch(now: Date, extra: Record<string, string>): URLSearchParams {
  return new URLSearchParams({
    active: "true",
    closed: "false",
    end_date_min: now.toISOString(),
    ...extra,
  });
}

function tagsOf(event: EventLite): readonly string[] {
  return (event.tags ?? []).flatMap((t) => (t.slug === undefined ? [] : [t.slug]));
}

/** `/events/pagination` 的 `pagination.totalResults`（形状也一并钉住——它不在顶层）。 */
async function fetchTotalResults(search: URLSearchParams): Promise<number> {
  const res = await fetch(`${GAMMA}/pagination?${search.toString()}`);
  expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
    true,
  );
  const body = (await res.json()) as { pagination?: { totalResults?: number } };
  expect(typeof body.pagination?.totalResults, "totalResults 不在 `pagination` 下了").toBe(
    "number",
  );
  return body.pagination!.totalResults!;
}

describe.skipIf(!process.env["LIVE_GAMMA"])("crypto 窄查询的 Gamma 契约（Live）", () => {
  it("`tag_slug` × `tag_id` 是 AND —— 跨垂类 tag `daily` 被钉回 crypto", async () => {
    const now = new Date();
    const search = liveSearch(now, {
      tag_slug: "daily",
      tag_id: String(CRYPTO_TAG_ID),
      order: "volume24hr",
      ascending: "false",
      limit: "100",
    });
    const withAnd = await fetchEvents(search);
    expect(withAnd.length).toBeGreaterThan(0);
    // AND 生效 ⇒ 每行都带 crypto tag。（不生效时实测混进 spx / xauusd / tsla / nvda。）
    expect(withAnd.filter((e) => !tagsOf(e).includes("crypto")).map((e) => e.slug)).toEqual([]);

    // 对照：去掉 tag_id 那一路，非 crypto 行会回来——若这条也全是 crypto，说明本闸失去判别力（tag 组成变了）。
    search.delete("tag_id");
    const bare = await fetchEvents(search);
    expect(bare.filter((e) => !tagsOf(e).includes("crypto")).length).toBeGreaterThan(0);
  }, 60_000);

  it("重复 `exclude_tag_id` 逐个生效 —— 选了 type 的宇宙里零滚动窗口，且 ≤ 单页 100", async () => {
    const search = liveSearch(new Date(), {
      tag_slug: "up-or-down",
      tag_id: String(CRYPTO_TAG_ID),
      order: "volume24hr",
      ascending: "false",
      limit: "100",
    });
    for (const id of ROLLING_TAG_IDS) search.append("exclude_tag_id", String(id));
    const rows = await fetchEvents(search);
    expect(rows.length).toBeGreaterThan(0);
    // 排除生效 ⇒ 一条滚动 cadence tag 都不剩。
    const rolling = rows.filter((e) =>
      tagsOf(e).some((slug) => ["5M", "15M", "1H", "4h"].includes(slug)),
    );
    expect(rolling.map((e) => e.slug)).toEqual([]);
    // 🔴「一页装得下」是实测（14~47），不是契约 —— 撞到 100 说明宇宙涨了，`rows` 得改成翻页。
    expect(rows.length).toBeLessThan(100);
  }, 60_000);

  it("`/events/pagination` 有 `pagination.totalResults`，且 `tag_id` 那一路 AND 在它上面同样生效", async () => {
    const now = new Date();
    const search = liveSearch(now, { tag_slug: "daily" });
    // ⚠️ 每发换一个 end_date_min，避开 Gamma CDN（缓存键无视参数顺序 ⇒ 换序对拍会拿到上一发的缓存）。
    const bare = await fetchTotalResults(search);
    search.set("end_date_min", new Date(now.getTime() + 1000).toISOString());
    search.set("tag_id", String(CRYPTO_TAG_ID));
    const anded = await fetchTotalResults(search);
    // 反向断言：`daily` 是跨垂类 tag（实测 74 里 52 条是 TSLA/NVDA/META/RUT），AND 生效 ⇒ 数字必须变小。
    // 若两者相等：要么 `tag_id` 被静默吞了（计数虚高数倍），要么 tag 组成变了 —— 两种都要人来看。
    expect(anded).toBeLessThan(bare);
    expect(anded).toBeGreaterThan(0);
  }, 60_000);

  it("`exclude_tag_id` 在计数端点上逐个生效（公式左项排掉四个滚动档）", async () => {
    const now = new Date();
    const search = liveSearch(now, { tag_slug: "bitcoin", tag_id: String(CRYPTO_TAG_ID) });
    const withRolling = await fetchTotalResults(search);
    search.set("end_date_min", new Date(now.getTime() + 1000).toISOString());
    for (const id of ROLLING_TAG_IDS) search.append("exclude_tag_id", String(id));
    const excluded = await fetchTotalResults(search);
    // 反向断言：bitcoin 挂着大量 5M/15M/… 预建窗口（实测 489 → 48），排除生效 ⇒ 必须显著变小。
    expect(excluded).toBeLessThan(withRolling);
    expect(excluded).toBeGreaterThan(0);
  }, 60_000);

  it("滚动档的计数左项恒为 0（公式全靠右项——这条假设塌了 `5M` 会显 2016+7）", async () => {
    const now = new Date();
    for (const [index, cadence] of ["5M", "15M", "1H", "4h"].entries()) {
      const search = liveSearch(new Date(now.getTime() + index * 1000), {
        tag_slug: cadence,
        tag_id: String(CRYPTO_TAG_ID),
      });
      for (const id of ROLLING_TAG_IDS) search.append("exclude_tag_id", String(id));
      // 该档自己的 tag 就在 exclude 集里 ⇒ 左项必须是 0。非 0 = `exclude_tag_id` 语义变了，
      // 而症状会是「侧栏 5M 显示上千」（未 collapse 的全部未来预建窗口）。
      expect(await fetchTotalResults(search), `${cadence} 左项不为 0`).toBe(0);
    }
  }, 60_000);

  it("keyset 游标翻页在**非键排序**下仍取全（offset 分页正是在这里不稳）", async () => {
    const now = new Date();
    const params = {
      tag_slug: "up-or-down",
      tag_id: String(CRYPTO_TAG_ID),
      order: "volume24hr",
      ascending: "false",
    };
    const countSearch = liveSearch(now, params);
    for (const id of ROLLING_TAG_IDS) countSearch.append("exclude_tag_id", String(id));
    const expected = await fetchTotalResults(countSearch);
    expect(expected).toBeGreaterThan(5); // 小于每页行数就测不出翻页

    // 故意用**小页**（5 行）强制多页游标 —— 实现用 limit=100 时现实数据只有一页，翻页那段不会被跑到。
    const ids = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const search = liveSearch(now, { ...params, limit: "5" });
      for (const id of ROLLING_TAG_IDS) search.append("exclude_tag_id", String(id));
      if (cursor !== null) search.set("after_cursor", cursor);
      const res = await fetch(`${GAMMA}/keyset?${search.toString()}`);
      expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
        true,
      );
      const body = (await res.json()) as {
        events?: readonly EventLite[];
        next_cursor?: string | null;
      };
      for (const event of body.events ?? []) ids.add(event.id);
      cursor = body.next_cursor ?? null;
      pages++;
    } while (cursor !== null && cursor !== "" && pages < 30);

    expect(pages).toBeGreaterThan(1); // 真的翻了页
    // 🔴 判据是**去重后条数 == 全库计数**：offset 分页在 `volume24hr` 大量 null 上会重复发行
    //（实测 2000 行里 95 行重复 ⇒ 约 95 个 event 从没被翻到）。keyset 不该有这个毛病。
    expect(ids.size).toBe(expected);
  }, 120_000);

  it("`/events/keyset` 同样认 `tag_id` / `exclude_tag_id`（type 宇宙靠它翻到底）", async () => {
    const search = liveSearch(new Date(), {
      tag_slug: "up-or-down",
      tag_id: String(CRYPTO_TAG_ID),
      limit: "100",
    });
    for (const id of ROLLING_TAG_IDS) search.append("exclude_tag_id", String(id));
    const res = await fetch(`${GAMMA}/keyset?${search.toString()}`);
    expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
      true,
    );
    const body = (await res.json()) as { events?: readonly EventLite[]; next_cursor?: unknown };
    const rows = body.events ?? [];
    // 形状：游标端点回 `events` 而非裸数组（我们靠 `next_cursor` 判到底）。
    expect(Array.isArray(body.events), "keyset 不再回 `events` 数组").toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    // 反向断言（两个参一起看）：若被静默吞掉，回来的是整个 crypto 宇宙（数千行、含滚动窗口）。
    expect(rows.length).toBeLessThan(100);
    const leaked = rows.filter(
      (e) =>
        !tagsOf(e).includes("crypto") ||
        tagsOf(e).some((slug) => ["5M", "15M", "1H", "4h"].includes(slug)),
    );
    expect(leaked.map((e) => e.slug)).toEqual([]);
  }, 60_000);

  it("滚动档网格 = 各系列**当前**窗口（live 窗口全在取数行内，U4）", async () => {
    for (const [facet, stepMs] of [
      ["5M", 5 * 60_000],
      ["15M", 15 * 60_000],
      ["1H", 60 * 60_000],
    ] as const) {
      const now = new Date();
      const { events } = await fetchCryptoSurfaceEvents({ facet, now });
      expect(events.length, `${facet} 空网格`).toBeGreaterThan(0);
      // 当前窗口的 endDate = now 之后第一个 cadence 边界（官方窗口按整边界切）。
      const boundary = Math.floor(now.getTime() / stepMs) * stepMs + stepMs;
      for (const event of events) {
        expect(Date.parse(event.endDate ?? ""), `${facet} ${event.slug} 不是当前窗口`).toBe(
          boundary,
        );
      }
    }
  }, 120_000);
});
