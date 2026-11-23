/**
 * fetchSeriesWindows — Instance strip 的**服务端取数**：按 Anchor 算出的一组兄弟窗 slug 一发批量取
 * （PRD D7/B3/B5，ADR-0065）。
 *
 * 🔴 **服务端自己算那组 slug，绝不接受调用方传 slug 数组**——否则就是开放转发器（SSRF）。本函数的
 * 入参只有「锚 slug + cadence + now」，slug 集合由域层 `windowSlugsAround` 生成。
 *
 * 用的是 gamma **已文档化的 `slug` 数组参**（同名参数重复传），实测一发上限恰好 100（101 → 422
 * `expected array length <= 100`），我们只要 25 ⇒ **不拆发**。
 *
 * 🔴 **线格式裁到四字段**（B5）：gamma 每条 event 原样 ≈ 6.7 KB（25 条 ≈ 168 KB），裁完 25 条 ≈ 1.5 KB
 * 量级（~100×）。透传不是「稍微浪费」，是把一个导航控件变成页面上最大的一次下载。漏裁方向无红灯
 * ⇒ 配下面的编译期 `WindowWireGate`（验它要 `tsc -b --force`）。
 *
 * **BFF（边缘 Worker）专用**——纯 I/O + domain 投影，零 React。
 */
import {
  parseWindowSlug,
  projectWindowOutcome,
  WINDOW_SIBLING_RANGE,
  windowSlugsAround,
  type SeriesWindowCadence,
  type WindowInstance,
} from "../../../domain/value-objects/seriesWindows";
import { gammaClient } from "../client/gammaClient";
import { toSearchParams } from "../client/gammaQuery";
import type { GammaEventDto } from "../map/gammaDto";
import type { AssertNever } from "./fetchFacetSurface";

/**
 * 本查询要读的 event 层 `closed`。
 *
 * ⚠️ **刻意不加进共享的 `GammaEventDto`**：那个类型被浏览面的线格式闸（`EventWireGate`）逐字段
 * 盯着，往里加一个只有本查询要的字段会连坐要求浏览面也裁它——而浏览面既不读它也不该多背一个字段。
 * 胜负判据要的是**事件级** `closed`（票 01 §5 实测就是从 event 上读的），不是 market 级那份。
 */
interface SeriesWindowEventDto extends GammaEventDto {
  readonly closed?: boolean;
}

/** `GET /api/prediction/v1/updown/windows` 一次返回：兄弟窗清单（oldest→newest 由调用方按 `endMs` 定序）。 */
export interface SeriesWindowsResponse {
  readonly windows: readonly WindowInstance[];
}

export interface FetchSeriesWindowsOptions {
  /** 本页正在展示的那个 Window instance 的 slug（= 取邻居时的中心）。 */
  readonly anchorSlug: string;
  readonly cadence: SeriesWindowCadence;
  /** 注入的时钟（legacy slug 形态的年代推断要它；服务端一律 `c.get("nowMs")`）。 */
  readonly nowMs: number;
  readonly signal?: AbortSignal;
}

/**
 * 从上游 event 裁出四字段线格式。**只映射真读得出的**：`endDate` 解不出时刻的行整条丢弃
 * （见 `toWindowInstance` 的 null 分支）——一个没有 `endMs` 的窗既标不出 chip 标签也排不进时间轴。
 */
function shapeWindowDto(event: SeriesWindowEventDto, endMs: number) {
  const market = event.markets?.[0];
  const closed = event.closed === true;
  return {
    slug: event.slug,
    endMs,
    // 胜负 = 链上结算结果（D6 双条件），随兄弟窗列表一发拿到，**零额外请求**。
    outcome: projectWindowOutcome({
      closed,
      outcomes: market?.outcomes,
      outcomePrices: market?.outcomePrices,
    }),
    closed,
  } satisfies WindowInstance;
}

/**
 * 🔒 **编译期漏裁闸**：`WindowInstance` 声明的四个字段必须被 `shapeWindowDto` 逐个映射
 * （同 `fetchFacetSurface` 的 `MarketWireGate`/`EventWireGate`，判例来自票 11 的教训——
 * 漏裁的方向**没有红灯**，只有壳少画东西）。
 *
 * 🔴 量的必须是 `ReturnType<typeof shapeWindowDto>`（函数**真实推断出的形状**），不是
 * `keyof WindowInstance`——后者只说「类型声明了该字段」，而闸要拦的恰恰是「声明了、函数忘了映射」。
 * ∴ `shapeWindowDto` **不许写返回类型标注**，反向那半边由 `satisfies WindowInstance` 兜。
 *
 * ⚠️ 今天四个字段全是必填 ⇒ 漏一个 `satisfies` 就先红了；本闸真正兜的是**将来往 `WindowInstance`
 * 加可选字段**那一天——那时 `satisfies` 会放行，只有这一行报 `Type '"<新字段>"' … 'never'`。
 * （验它要 `tsc -b --force`：增量缓存会让改动过的那次编译看起来是绿的。）
 */
export type WindowWireGate = AssertNever<
  Exclude<keyof WindowInstance, keyof ReturnType<typeof shapeWindowDto>>
>;

function toWindowInstance(event: SeriesWindowEventDto): WindowInstance | null {
  const endMs = Date.parse(event.endDate ?? "");
  if (!Number.isFinite(endMs)) return null;
  return shapeWindowDto(event, endMs);
}

/**
 * 锚 → ±`WINDOW_SIBLING_RANGE` 个兄弟窗（含锚），一发 gamma `?slug=a&slug=b…` 取回 → 裁四字段。
 *
 * **锚解不开 → 空清单**（不打上游）：调用方的守卫本该先拦住这种输入，这里是第二道（域层与路由层
 * 用的是同一个 `parseWindowSlug`，不会两处判据打架）。
 *
 * 上游挂 → 抛（路由转 502，壳据此**整行不出现**、图/盘口/下单照常）。
 * **不做「缺哪个补哪个」**：gamma 没返的窗就是没上架 / 已被清理，行上直接不排那一格（D8b）。
 */
export async function fetchSeriesWindows(
  options: FetchSeriesWindowsOptions,
): Promise<SeriesWindowsResponse> {
  const { anchorSlug, cadence, nowMs, signal } = options;
  const anchor = parseWindowSlug(anchorSlug, cadence, nowMs);
  if (anchor === null) return { windows: [] };

  const slugs = windowSlugsAround(anchor, WINDOW_SIBLING_RANGE);
  const dtos = await gammaClient
    .get("events", {
      searchParams: toSearchParams({ slug: slugs, limit: slugs.length }),
      ...(signal ? { signal } : {}),
    })
    .json<readonly SeriesWindowEventDto[]>();

  const windows = dtos.flatMap((dto) => {
    const instance = toWindowInstance(dto);
    return instance === null ? [] : [instance];
  });
  return { windows: windows.sort((a, b) => a.endMs - b.endMs) };
}
