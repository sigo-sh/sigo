/**
 * gammaLiveProbe —— **live 契约哨兵专用**的裸上游探针（ADR-0084 D3 那批打真 Gamma 的测试共用）。
 *
 * 为什么要有它、又为什么**不能**换成生产代码：哨兵的整个价值在于「用一条**独立于实现**的路径复算同一个
 * 数字」——它自己拼 URL、自己翻页、自己数行。生产取数改形状时（`full-scan` 已随 D8 票 10 退役），
 * 哨兵仍要能证明「新公式 == 旧语义」。∴ 这里刻意只依赖 `fetch`。
 *
 * 抽出来的原因是**曾有两个哨兵逐字复制这几样东西**（sports/esports 那份 + union 三面那份），票 10 又加了
 * 第三份（root-universe 四面）：`crawlKeyset` 的翻页上限、「`totalResults` 不在 `pagination` 下了」这类失败
 * 讯息，漂开了就会出现「三个哨兵对同一个上游形状有三套说法」。
 *
 * ⚠️ **不进任何 published 门**（`index.ts` / `server.ts` 都不导它）⇒ 生产 bundle 里不存在。**也不 import
 * vitest**：探针只用裸 `fetch` + `throw`，断言留给调用方的测试——这样它自己是纯的，且**能被 typecheck 覆盖**
 * （tsconfig 把测试文件整个排除在外，而探针不是测试文件 ⇒ 反而进得去；票 09 的 review 正是靠人眼才发现
 * 一个哨兵在读被删掉的字段）。
 */

/** Gamma 只读 API base（哨兵直连，不经 `gammaClient`——那是被测对象的一部分）。 */
export const GAMMA_BASE_URL = "https://gamma-api.polymarket.com";

/** 哨兵只看这几个字段（不复用 `GammaEventDto`：那也是被测对象的一部分）。 */
export interface ProbeEventLite {
  readonly id: string;
  readonly volume24hr?: number | string | null;
  readonly live?: boolean;
  readonly ended?: boolean;
  readonly startTime?: string | null;
  readonly endDate?: string | null;
  readonly tags?: readonly { readonly slug?: string }[];
}

/**
 * 打一发 Gamma 并解 JSON。
 *
 * 🔴 **上游不可用 ≠ 契约变更**：讯息里说清楚，别让后来人把网络抖动当「Gamma 改了契约」（反之更糟——把真的
 * 契约变更当抖动静音）。
 */
export async function probeJson<T>(path: string, search: URLSearchParams): Promise<T> {
  const res = await fetch(`${GAMMA_BASE_URL}${path}?${search.toString()}`);
  if (!res.ok) {
    throw new Error(
      `[gammaLiveProbe] gamma HTTP ${res.status} on ${path}: upstream unavailable, not a contract change`,
    );
  }
  return (await res.json()) as T;
}

/** `/events/pagination` 的全库匹配总数（= 服务端计数公式算的那个数）。 */
export async function probeTotalResults(search: URLSearchParams): Promise<number> {
  const body = await probeJson<{ pagination?: { totalResults?: number } }>(
    "/events/pagination",
    search,
  );
  const total = body.pagination?.totalResults;
  if (typeof total !== "number") {
    // 探针讯息走英文（同服务端 ops 日志口径，不进 i18n）。
    throw new Error(
      "[gammaLiveProbe] totalResults is no longer under `pagination` (shape changed)",
    );
  }
  return total;
}

/** 某 tag slug 当前的 Gamma tag id（`GET /tags/slug/<slug>`；id 无文档保证，故哨兵逐个复核）。 */
export async function probeTagId(slug: string): Promise<number> {
  const res = await fetch(`${GAMMA_BASE_URL}/tags/slug/${slug}`);
  if (!res.ok) throw new Error(`[gammaLiveProbe] gamma HTTP ${res.status} for /tags/slug/${slug}`);
  const tag = (await res.json()) as { id?: number | string };
  return Number(tag.id);
}

/** 哨兵的「跑飞了」护栏（与实现的 `KEYSET_MAX_PAGES` 各自独立——两边共用一个常量就不是独立复算了）。 */
const PROBE_MAX_PAGES = 60;

/** 游标翻到底拉一条 keyset 查询的全部行（页大小 100，同上游硬顶）。 */
export async function crawlKeyset(search: URLSearchParams): Promise<ProbeEventLite[]> {
  const rows: ProbeEventLite[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = new URLSearchParams(search);
    page.set("limit", "100");
    if (cursor !== null) page.set("after_cursor", cursor);
    const body = await probeJson<{
      events?: readonly ProbeEventLite[];
      next_cursor?: string | null;
    }>("/events/keyset", page);
    const pageRows = body.events;
    if (pageRows === undefined) {
      throw new Error(
        "[gammaLiveProbe] keyset no longer returns an `events` array (shape changed)",
      );
    }
    rows.push(...pageRows);
    cursor = body.next_cursor ?? null;
    pages++;
  } while (cursor !== null && cursor !== "" && pages < PROBE_MAX_PAGES);
  return rows;
}

/**
 * 某面 tag id 查询的基参：`closed=false` + 逐个 `append` 的 `tag_id`。
 * **重复传 = OR**（union 面的并集，FINDINGS-U1 实测）；**只传一个 = 普通过滤**（root-universe 面的父宇宙）
 * ——同一个构造，两种面各取所需。
 */
export function unionSearchParams(tagIds: readonly number[]): URLSearchParams {
  const search = new URLSearchParams({ closed: "false" });
  for (const id of tagIds) search.append("tag_id", String(id));
  return search;
}
