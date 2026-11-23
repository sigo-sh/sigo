// @sigla/prediction/server —— 本 context 的**服务端消费面**（ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）。
//
// 与 `.` 门分的是**不同的轴**：`.` 分「平台 UI 轴」（平台中立 headless Published Language，两壳共同消费），
// 本门分「**运行时目标轴**」——门后只有**只能在服务端跑**的面（Gamma 服务端翻页聚合 + 上游零 CORS 的
// crypto-price 取数 + 它们所需的 domain 投影/白名单），消费方是 Worker 而非壳。
//
// 存在理由（实测，非推测）：服务端消费方吃 `.` 门 barrel 时，barrel 会把 `headless/hooks/*` 一起拖进
// Worker bundle——zustand store 有模块级副作用 ⇒ esbuild 不敢剥，实测 250.85 KiB 里混着 17KB
// `react.production.js` + 16KB `zustand/middleware` + 9KB headless hooks。**单门原则在服务端消费方这里会反噬。**
//
// 出口纪律：本门**禁 React 与任何 UI 栈**——`arch-headless-purity` 覆盖两门，但规格不同：`.` 门放行
// react（RN 自带），本门连 react 一起禁（这扇门存在的全部理由就是别让它进 Worker bundle）。
// 同 `.` 门的一条：**index = 真实消费面**，只导出真有服务端消费方的符号。
// 这里只是**再导出**——`domain/calculators/predictionSurfaceRegistry` / `domain/calculators/cryptoSurface` 等是两侧共用的，
// 文件不挪动，`.` 门照旧发布它们给壳。

// —— Gamma 服务端读聚合（越 100-cap 翻页 → domain 投影；公开数据、零密钥）——
// canonical split endpoints（ADR-0084 D4）：网格页 / 侧栏全档计数。
export {
  fetchCryptoSurfaceCounts,
  fetchCryptoSurfaceEvents,
} from "./infrastructure/gamma/fetch/fetchCryptoSurface";
export { fetchWeatherSurfaceFullSet } from "./infrastructure/gamma/fetch/fetchWeatherSurface";
/** 纯浏览面两个出口（ADR-0084 D7/D8）：网格页 / 侧栏全档计数。 */
export { fetchSurfaceCounts, fetchSurfaceEvents } from "./infrastructure/gamma/fetch/fetchSurface";
/**
 * Trending 落地页取数（ADR-0085 D3）。**不是聚合**——一发上游 + 裁线格式；它进 BFF 的理由是
 * 「共享边缘缓存 + 线格式收口只有服务端做得到」，不是 ADR-0072 那三条痛点（见文件头）。
 */
export { fetchTrendingSurface } from "./infrastructure/gamma/fetch/fetchTrendingSurface";
export {
  fetchPredictionSearch,
  type PredictionSearchEventDto,
  type PredictionSearchSurfaceResponse,
} from "./infrastructure/gamma/fetch/fetchPredictionSearch";
export {
  DEFAULT_PREDICTION_SEARCH_SORT,
  DEFAULT_PREDICTION_SEARCH_STATUS,
  PREDICTION_SEARCH_SORTS,
  PREDICTION_SEARCH_STATUSES,
  isPredictionSearchSort,
  isPredictionSearchStatus,
} from "./domain/value-objects/predictionSearchQuery";
export type {
  PredictionSearchSort,
  PredictionSearchStatus,
} from "./domain/value-objects/predictionSearchQuery";

/**
 * Instance strip 的兄弟窗取数（票 03）：**slug 集合由服务端按锚算出**，绝不接受调用方传数组
 * （开放转发器 = SSRF）。同族的 `parseWindowSlug` 一并出门——路由的白名单用「能不能被该 cadence
 * 解析」当判据，比正则紧，且与取数用的是同一个函数（两处判据不会打架）。
 */
export {
  fetchSeriesWindows,
  type SeriesWindowsResponse,
} from "./infrastructure/gamma/fetch/fetchSeriesWindows";
export {
  isSeriesWindowCadence,
  parseWindowSlug,
  type SeriesWindowCadence,
} from "./domain/value-objects/seriesWindows";

/**
 * 评论端点的两道参数白名单（ADR-0088 / 票 11）。**同时是 SSRF 闸**：上游 `/comments` 对任意真实字段名的
 * `order` 都返 200、对非法值静默回落也返 200 ⇒ 透传 = 开放转发器 + 缓存键爆炸，且拼错没有红灯。
 * 🔴 本门**只出这两个守卫与枚举类型**——entity class 与 BigNumber 一律不过线（ADR-0085 D2 不服务端预投影）。
 */
export { isCommentSort, isCommentAudience } from "./domain/value-objects/commentQuery";
export type { CommentSort, CommentAudience } from "./domain/value-objects/commentQuery";
/**
 * 评论取数（ADR-0088 D3/D4）：一发上游 + 去重赞数 + 裁线格式。`shapeCommentDto` 一并出门——测试夹具
 * 拿它产出**逐字同形**的期望值，自己拼一份就绕开了 `CommentWireGate`（Hot topics 票 01 的教训）。
 */
export { fetchComments, shapeCommentDto } from "./infrastructure/gamma/fetch/fetchComments";
/** 第三个旋钮的守卫（挂载体两档）——与上面两个同位置、同理由，路由不内联字面量。 */
export { isCommentStreamKind } from "./domain/value-objects/commentStream";

// —— 纯浏览 facet 面注册表：路由把 `/api/prediction/v1/<key>` 的 key 交给它校验（未注册 → 404）——
export { isSurfaceKey } from "./domain/calculators/browse/predictionSurfaceRegistry";
export type { SurfaceKey } from "./domain/calculators/browse/predictionSurfaceRegistry";

// —— updown 窗口起始价：上游零 CORS ⇒ 只能经我方代理取，浏览器打不通 ——
export { fetchCryptoWindow } from "./infrastructure/crypto-window/fetchCryptoWindow";
// 🔴 两条参数白名单同时是 SSRF 闸与金融正确性闸（上游对未知 symbol/variant 返 200 + 另一组数）——
// 代理放行前必须先过它们，见各自文件头。
export { rtdsSymbolForTicker } from "./domain/value-objects/cryptoPriceSymbol";
export { isAllowedWindowVariant } from "./domain/value-objects/cryptoWindowVariant";
