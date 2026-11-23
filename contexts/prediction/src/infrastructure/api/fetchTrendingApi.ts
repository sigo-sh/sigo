/**
 * fetchTrendingApi — 客户端**打自家 BFF** `/api/prediction/v1/trending`（ADR-0085（0085-prediction-browse-wire-format-and-trending-into-bff） D3；非直连 gamma）。
 *
 * 与 `infrastructure/gamma/fetchTrendingSurface`（服务端取数 + 裁线格式）对偶：那个打上游、这个打我方
 * 端点 + 把 `events`（浏览线格式）经 `mapGammaEvent` 复原成领域 `PredictionEvent`。ky 实例与复原函数
 * 复用同目录的 `fetchFacetSurfaceApi`——线格式只有一套。
 *
 * **无参数**：口径（`order=volume24hr&ascending=false&active=true&closed=false&limit=100`）整条钉在服务端。
 * 旧的 `tagSlug` / `limit` 两参**随本次搬迁一并拔掉**：十一个 category key 今天全是 bespoke surface
 * ⇒ `useTrendingEvents` 的 `enabled` 在传 `tagSlug` 时恒 false，那条分支从没执行过；留着 = 多一维缓存键
 * 换一条没有调用方的能力，且**传了不报错、静默无效**比死代码更坏。
 */
import { safeBN, type ApiConfig } from "@sigla/shared-kernel";

import type { HotTopic } from "../../domain/calculators/browse/hotTopics";
import type { PredictionEvent } from "../../domain/entities/PredictionEvent";
import type { HotTopicDto } from "../gamma/fetch/fetchTrendingSurface";
import { mapEvents } from "./fetchFacetSurfaceApi";
import { localeInput, predictionClient } from "./predictionContractClient";

/**
 * Trending 端点复原后的领域态：**两层**热门池（ADR-0087 D6）+ 同一份响应里带来的 Hot topics 榜
 * （ADR-0086 D6）。
 */
export interface TrendingSurface {
  /** 官方编辑精选层（已滤 `ended`）——网格排在前面，头条也从它里面挑（ADR-0087 D7）。 */
  readonly featured: readonly PredictionEvent[];
  /** 成交量层（已滤 `ended`、已对 `featured` 去重）。 */
  readonly events: readonly PredictionEvent[];
  readonly hotTopics: readonly HotTopic[];
}

/** 线格式一行 → 域内一行（金额 string 一进域立刻 `safeBN`，金融算术硬规则）。 */
function restoreHotTopic(dto: HotTopicDto): HotTopic {
  const common = { volume24hr: safeBN(dto.volume24hr), eventCount: dto.eventCount };
  return dto.kind === "facet"
    ? { kind: "facet", surface: dto.surface, facet: dto.facet, ...common }
    : { kind: "category", surface: dto.surface, ...common };
}

/** 打 Trending 端点 → 复原领域态（层内顺序 = 服务端顺序 = 各自那发上游的顺序）。 */
export async function fetchTrendingApi(
  api: ApiConfig,
  signal?: AbortSignal,
): Promise<TrendingSurface> {
  const body = await predictionClient(api).trendingSurface(localeInput(), signal ? { signal } : {});
  // 两处 `?? []`：web 与 server 是**分别部署**的两个单元（ADR-0083）⇒ 存在「新壳打旧 Worker」的偏斜
  // 窗口，那时这些字段真的会缺。缺 `hotTopics` = 榜空 = 整栏不渲；缺 `featured` = 精选层为空 = 头条
  // 回落到成交量层挑（ADR-0087 D7 的总函数在空输入上的定义）= 今天的行为。两者都与服务端算完就是空
  // 数组走同一条路径。
  return {
    featured: mapEvents(body.featured ?? []),
    events: mapEvents(body.events),
    hotTopics: (body.hotTopics ?? []).map(restoreHotTopic),
  };
}
