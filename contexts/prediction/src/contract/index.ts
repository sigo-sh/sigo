// `@sigla/prediction/contract`：Polymarket 读聚合面与 builder 签名面的线上形状（ADR-0319 §1）——调用方（两壳）与实现方
// （apps/server）共用。只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
export { BUILDER_API_BASE, PREDICTION_API_BASE } from "./base";
export { builderSignEndpoint } from "./builder";
export {
  cryptoSurfaceCountsEndpoint,
  cryptoSurfaceEventsEndpoint,
  cryptoWindowEndpoint,
  predictionCommentsEndpoint,
  predictionSearchEndpoint,
  surfaceCountsEndpoint,
  surfaceEventsEndpoint,
  trendingSurfaceEndpoint,
  updownWindowsEndpoint,
  weatherSurfaceEventsEndpoint,
} from "./surfaces";
export {
  EVENT_CATEGORY_WIRE_KEYS,
  commentWireSchema,
  eventWireSchema,
  hotTopicWireSchema,
  marketWireSchema,
  searchEventWireSchema,
  teamWireSchema,
  windowInstanceWireSchema,
} from "./wire";
