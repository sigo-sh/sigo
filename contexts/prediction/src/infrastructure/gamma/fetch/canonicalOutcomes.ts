/**
 * canonicalOutcomes — **英文基线 join**（SIGLA-564）：给被本地化的 event 贴上不随 locale 漂的
 * `canonicalOutcomes`，供 ACL 裁定 `OutcomeToken.side`。
 *
 * ## 为什么必须 join，而不是查某个字段
 *
 * Gamma 把 `outcomes` **这个判别式**也一起本地化了。2026-09-08 实测（`/events/keyset`，
 * `order=volume24hr`，limit 100 = 2774 条 market，逐 `conditionId` 与英文基线对拍）：
 *
 * - 15 个 Gamma locale 里 **13 个翻 `Yes`/`No`**（只有 `en` / `ms` 一条不翻）——`zh` 是 `["是","否"]`、
 *   `de` `["Ja","Nein"]`、`ja` `["はい","いいえ"]`…；`th`/`vi`/`id` 覆盖率低些（788/2774）但同样中招。
 * - `Up`/`Down` 也翻，而且**同一门语言内有多种译法**（`zh` 见过 `涨/跌` 与 `上涨/下跌`；`de` 一门语言
 *   就有 5 组：`Hoch/Runter`、`Steigt/Fällt`、`Höher/Niedriger`、`Steigend/Fallend`、`Aufwärts/Abwärts`）
 *   ⇒ **「按语言维护一张归一化表」这条路（票面方案 A）被实测证伪**，上游改一次译法就静默复发。
 * - `Over`/`Under` 与 `Odd`/`Even` 今天**一条都没翻**（461 条对照组全等），但那是观测不是契约 ⇒
 *   三组判别式一视同仁走 canonical side。
 *
 * 逐字段对拍同一条 market 的 en / zh 响应（84 个键）后确认：**不存在**一个不随 locale 变、又能定出侧别
 * 的上游字段（没有 `outcomeSlugs` 之类；变的只有 `outcomes` / `question` / `groupItemTitle` 与实时金额）。
 * ∴ 只剩 join 这一条路。
 *
 * ## join 的形态
 *
 * - 🔴 **key = `clobTokenId`（逐侧），不是 `conditionId`（逐 market）**。两者都不随 locale 变，但按
 *   market 对齐会**默认两份响应的 `outcomes` 顺序一致**——那正是本 context 明令不许的跨响应 index
 *   假设（CONTEXT §isYesNo：靠 index 猜侧会**静默买反侧**，而 `clobTokenId` 就是 CLOB 下单主键）。
 *   按 token id 对齐后，剩下的只有**单份响应内**的 `outcomes[i] ↔ clobTokenIds[i]`——那是 Polymarket
 *   自己的 stringified 数组 quirk，`mapGammaEvent` 一直就是这么读的。同一发请求、零额外成本。
 * - **基线来源 = `GET /events?id=…&limit=…` 不带 `locale`**（实测：`id` 可重复传取一批；**`limit` 必须
 *   显式给**，否则默认只回 20 条）。**不是** per-market 的 CLOB `/markets/{conditionId}`——那是 N 发请求，
 *   贵一个数量级（票面明令不许）。
 * - ⛔ **绝不拿 `outcomes` 的 index 约定替代 join**（`outcomes[0] === Yes`）：CONTEXT §isYesNo 写明非-Yes/No
 *   market 两侧顺序不稳（实测同一对队伍两种顺序都出现），靠 index 会**静默买反侧**。
 *
 * ## 降级
 *
 * 基线那一发挂了 → **原样返回、不抛**：canonical side 退回按本地化 label 判（= 修之前的行为，那些卡片
 * 少画一张），而抛会把整个浏览面变成 502。这与「精选层挂了回空数组」同一条判例：可用性关切落在取数层。
 *
 * ⚠️ **切批之间按批降级、不是全有全无**（`allSettled`）：250 条 event 切 3 批时第 2 批超时，另外两批
 * 取回的基线照贴——否则一次抖动会把整页的侧别一起打回原形。
 *
 * ⚠️ **不是 BFF 专用**：浏览面 / Trending / 搜索走服务端，但**详情页 `fetchEventBySlug` 从浏览器直连**
 * （ADR-0085 只收编了浏览路径）⇒ 非英文 locale 的详情页首屏会多串一发 Gamma 往返，且这里的
 * `console.warn` 在那条路上落在浏览器控制台、服务端看不到。这是「二元盘详情页两侧价整块不出」的代价，
 * 换的是它能渲出来。纯 I/O，零 React。
 */
import { canonicalSideOfEnglishLabel } from "../../../domain/entities/OutcomeToken";
import { gammaClient } from "../client/gammaClient";
import type { GammaLocale } from "../client/gammaLocale";
import type { GammaEventDto, GammaMarketDto } from "../map/gammaDto";
import { parseStringifiedArray } from "../map/mapGammaEvent";
import { GAMMA_PAGE_SIZE } from "./fetchEventsByKeyset";

/** 取基线时的可选项（与其它 fetcher 同口径：可取消、可覆盖超时）。 */
export interface CanonicalOutcomesOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/**
 * 这条 market 的两侧 label 是否**已经能认出 canonical side**（= 它就是英文基线，不必再问上游）。
 *
 * 判据故意只看「恰两侧且两侧都认得出」：三侧以上的多结果盘没有侧别语义、`Odd`/`Even` 与队名盘认不出
 * 也**确实**没有侧别，但我们分不清「本来就没有」与「被译了」——那两种在这里都算 `false`，多问一次上游
 * 换「绝不猜侧」。省流的收益在另一半：Yes/No 与 Over/Under 没被译的那些 event 一发都不多打。
 */
function marketSidesAlreadyCanonical(dto: GammaMarketDto): boolean {
  const labels = parseStringifiedArray(dto.outcomes);
  if (labels.length !== 2) return false;
  const sides = labels.map((label) => canonicalSideOfEnglishLabel(label));
  return sides[0] !== null && sides[1] !== null && sides[0] !== sides[1];
}

/** 该 event 有没有哪条腿需要问英文基线（全部腿都认得出 ⇒ 免了这一发）。 */
function needsCanonicalBaseline(dto: GammaEventDto): boolean {
  return (dto.markets ?? []).some((market) => !marketSidesAlreadyCanonical(market));
}

/** 把 id 切成 ≤ 单页硬顶的批（`/events` 单页顶 100，见 `GAMMA_PAGE_SIZE`）。 */
function chunk(ids: readonly string[], size: number): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += size) batches.push([...ids.slice(i, i + size)]);
  return batches;
}

/**
 * 取一批 event 的英文基线，归成 **`clobTokenId → 该侧的英文 label`**。
 *
 * 🔴 **`limit` 必须显式给**：不给的话 `/events` 默认只回 20 条，而少回的那些**没有红灯**
 * ——它们只是拿不到基线、静默退回按本地化 label 判，也就是本模块要修的那个 bug 本身。
 *
 * 🔴 **按批 `allSettled` 而非 `Promise.all`**：一批挂掉不该把另外两批已经取回的基线一起丢掉
 * （那会让整页的侧别一起打回原形，而不是丢掉那一批）。
 */
async function fetchEnglishLabelByTokenId(
  ids: readonly string[],
  options: CanonicalOutcomesOptions,
): Promise<ReadonlyMap<string, string>> {
  const { signal, timeoutMs } = options;
  const batches = chunk(ids, GAMMA_PAGE_SIZE);
  const settled = await Promise.allSettled(
    batches.map((batch) => {
      const searchParams = new URLSearchParams();
      for (const id of batch) searchParams.append("id", id);
      searchParams.set("limit", String(batch.length));
      return gammaClient
        .get("events", {
          searchParams,
          ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
          ...(signal ? { signal } : {}),
        })
        .json<readonly GammaEventDto[]>();
    }),
  );
  // 只留 `clobTokenId → 英文 label` 这一格，整份基线响应随即可回收（它与本地化那一发同量级，
  // 两份都留在内存里是 Worker 上最不该做的事）。
  const byTokenId = new Map<string, string>();
  for (const result of settled) {
    if (result.status === "rejected") {
      // 服务端 ops 日志走英文（不进 i18n）；`console.warn` 在 no-console 白名单内。
      console.warn("[canonicalOutcomes] one english baseline batch failed", result.reason);
      continue;
    }
    for (const event of result.value) {
      for (const market of event.markets ?? []) {
        // **单份响应内**的 index 对齐（Polymarket stringified 数组 quirk，同 `mapGammaMarket`）：
        // 这一步不跨响应，∴ 不构成「靠 index 猜侧」。
        const tokenIds = parseStringifiedArray(market.clobTokenIds);
        const labels = parseStringifiedArray(market.outcomes);
        for (let i = 0; i < tokenIds.length && i < labels.length; i++) {
          byTokenId.set(tokenIds[i]!, labels[i]!);
        }
      }
    }
  }
  return byTokenId;
}

/**
 * 给一条 market 贴 `canonicalOutcomes` —— **逐 `clobTokenId` 查英文 label**，按本条 market 自己的
 * token 顺序拼回去 ⇒ 贴出来的数组与它自己的 `outcomes`/`clobTokenIds` 同序，跨响应零 index 假设。
 *
 * 两种情况原样返回：① 有任何一侧在基线里查不到（**宁可少画也不猜半边**）；② 与本地化 label 逐项相同
 * （这条 market 压根没被译，贴了只是白烧线上字节）。
 */
function annotateMarket(
  dto: GammaMarketDto,
  baseline: ReadonlyMap<string, string>,
): GammaMarketDto {
  const tokenIds = parseStringifiedArray(dto.clobTokenIds);
  if (tokenIds.length === 0) return dto;
  const english: string[] = [];
  for (const tokenId of tokenIds) {
    const label = baseline.get(tokenId);
    if (label === undefined) return dto;
    english.push(label);
  }
  const localized = parseStringifiedArray(dto.outcomes);
  // 比**解析后的数组**而非原串：上游发的是 `'["Yes", "No"]'`（逗号后有空格），比串会把「没被译」
  // 误判成「被译了」，白贴一份线上字节。
  if (english.length === localized.length && english.every((l, i) => l === localized[i]))
    return dto;
  return { ...dto, canonicalOutcomes: JSON.stringify(english) };
}

/**
 * 给一批本地化 event 贴上英文基线的 `outcomes`（`canonicalOutcomes`）。
 *
 * **英文请求直接原样返回**：`locale === undefined`（不带参）与 `"en"` 下 `outcomes` 本身就是基线，
 * ACL 会拿它自己当基线用。
 */
export async function annotateCanonicalOutcomes(
  events: readonly GammaEventDto[],
  locale: GammaLocale | undefined,
  options: CanonicalOutcomesOptions = {},
): Promise<readonly GammaEventDto[]> {
  if (locale === undefined || locale === "en") return events;
  const ids = events.filter((e) => e.id && needsCanonicalBaseline(e)).map((e) => e.id);
  if (ids.length === 0) return events;

  let baseline: ReadonlyMap<string, string>;
  try {
    baseline = await fetchEnglishLabelByTokenId(ids, options);
  } catch (error) {
    // 服务端 ops 日志走英文（不进 i18n）；`console.warn` 在 no-console 白名单内。
    console.warn(
      "[canonicalOutcomes] english baseline unavailable; outcome sides fall back to localized labels",
      error,
    );
    return events;
  }
  if (baseline.size === 0) return events;

  return events.map((event) => {
    const markets = event.markets;
    if (markets === undefined) return event;
    const annotated = markets.map((market) => annotateMarket(market, baseline));
    // 一条都没贴上就复用原对象（下游按引用去重 / 缓存的地方不必多认一份新身份）。
    return annotated.some((m, i) => m !== markets[i]) ? { ...event, markets: annotated } : event;
  });
}
