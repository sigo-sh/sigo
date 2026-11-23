/**
 * fetchEventBySlug — Gamma 发现：按服务端 `slug` 取单个 event（详情页数据源，ADR-0065 决策 5）。
 *
 * `GET /events?slug={slug}` 返回数组（0/1 项）；取首项经 `mapGammaEvent` 归一化为 `PredictionEvent`。
 * 未命中 / 首项 unmappable → null（详情页据此渲空态，不崩）。slug 直用服务端值、绝不合成。
 *
 * 🔴 **足球条件补一发**（票 13）：足球的 SPREAD/TOTAL 不在本 event 里而在兄弟 `-more-markets` 上，
 * 浏览面早已把它们并进主行（票 06）⇒ 详情页不补这一发，行卡上点得到的那两档在详情页里根本不存在。
 * 判据与合并**共用 `joinSiblingGameMarkets`**（同一个数据判据「有决胜盘、自身两列全空、真画得出 game 行」
 * ⇒ 只有足球那种行发得出来，其余盘一发不多），⛔ 不合成兄弟 slug、⛔ 不为它拉新端点。
 */
import type { PredictionEvent } from "../../../domain/entities/PredictionEvent";
import { gammaClient } from "../client/gammaClient";
import { toGammaLocale } from "../client/gammaLocale";
import type { GammaEventDto } from "../map/gammaDto";
import { mapGammaEvent } from "../map/mapGammaEvent";
import { joinSiblingGameMarkets } from "../map/siblingGameMarkets";
import { annotateCanonicalOutcomes } from "./canonicalOutcomes";

export interface FetchEventBySlugOptions {
  readonly slug: string;
  readonly locale?: string;
  readonly signal?: AbortSignal;
}

export async function fetchEventBySlug(
  options: FetchEventBySlugOptions,
): Promise<PredictionEvent | null> {
  const { slug, locale, signal } = options;
  const gammaLocale = toGammaLocale(locale);
  const dtos = await gammaClient
    .get("events", {
      searchParams: { slug, ...(gammaLocale ? { locale: gammaLocale } : {}) },
      ...(signal ? { signal } : {}),
    })
    .json<readonly GammaEventDto[]>();

  const first = dtos[0];
  // ⚠️ **truthy 判据照旧、⛔ 不收窄成 `=== undefined`**：它兜的是 `[null]` 这类非对象元素，而下面的归组
  // 第一件事就是读 `.markets`（`needsSiblingLines`）⇒ 收窄一下，本该渲空态的输入会变成整页报错。
  if (!first) return null;
  // 归组**在映射之前**：合并改的是 `markets`，而 `kind` 与三档分组都从它推出来（同浏览脊柱的次序）。
  // 这一发只在 needy 时才发，且失败降级为「照旧只有 MONEYLINE 组」——详情页不会因为它多一个 502 源。
  // ⚠️ **不传 `timeoutMs`** ⇒ 吃 `gammaClient` 的 10s 默认：读聚合那条 25s 的放宽是给「一次请求扇出
  // 4~22 发」定的，详情页首屏正等在这一发上（见 `gammaQuery.ts` 的「别让详情页也等 25s」）。
  const joined = (await joinSiblingGameMarkets([first], { ...(signal ? { signal } : {}) }))[0];
  // 英文基线 join（SIGLA-564）：详情页同样吃本地化 `outcomes` ⇒ 不贴的话二元盘两侧价整块不出。
  // 一条 event 一发 `/events?id=`，且只在真有认不出的腿时才发（英文/`ms` 与未被译的赛事盘一发不多）。
  // ⚠️ 这一发**跑在浏览器里**（详情页直连 gamma，不经 BFF），非英文 locale 的首屏因此多串一个往返。
  // ⚠️ 上面归组进来的兄弟腿不在基线批里（它们属于另一条 event id）——今天无碍，因为兄弟 join 不带
  // locale、腿是英文的；把 locale 串进去的那天要同步扩这一批，同 `fetchFacetSurface` 的那条注释。
  const annotated = (
    await annotateCanonicalOutcomes([joined ?? first], gammaLocale, {
      ...(signal ? { signal } : {}),
    })
  )[0];
  return mapGammaEvent(annotated ?? joined ?? first);
}
