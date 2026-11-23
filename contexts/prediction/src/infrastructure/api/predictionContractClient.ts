import ky from "ky";

import { createContractClient } from "@sigla/contract-kit/client";
import type { ApiConfig } from "@sigla/shared-kernel";

import {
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
} from "../../contract";
import { predictionApiLocale } from "./predictionApiLocale";

/**
 * 第一方 prediction BFF（公开读聚合，边缘缓存）的契约客户端（ADR-0319 §2）：路径、入参、响应线格式全部来自
 * `@sigla/prediction/contract` 的描述符，响应宽松解析。
 *
 * `retry: 0`：BFF 是我们自己的边缘端点，它 502 多半是上游 gamma 挂了——立即重打没意义（上游还没好），
 * 且会拖慢错误态呈现。瞬时抖动交给 React Query 的 refetchInterval + 一次 RQ retry 兜。
 * 超时分两档：聚合面 15s；crypto-price / 兄弟窗这类单发小查询 10s。
 */
const ENDPOINTS = {
  cryptoSurfaceEvents: cryptoSurfaceEventsEndpoint,
  cryptoSurfaceCounts: cryptoSurfaceCountsEndpoint,
  cryptoWindow: cryptoWindowEndpoint,
  updownWindows: updownWindowsEndpoint,
  weatherSurfaceEvents: weatherSurfaceEventsEndpoint,
  trendingSurface: trendingSurfaceEndpoint,
  predictionSearch: predictionSearchEndpoint,
  predictionComments: predictionCommentsEndpoint,
  surfaceEvents: surfaceEventsEndpoint,
  surfaceCounts: surfaceCountsEndpoint,
} as const;

const surfaceHttp = ky.create({ timeout: 15_000, retry: 0 });
const quickHttp = ky.create({ timeout: 10_000, retry: 0 });

/**
 * origin 逐请求现读（ADR-0083 D8）：别把结果烤进模块级，那会快照到壳注入之前的空值。
 * 未注入 = 同源（`baseUrl: ""` ⇒ 请求逐字节同同源相对请求）。
 */
export function predictionClient(api: ApiConfig, timeout: "surface" | "quick" = "surface") {
  return createContractClient(timeout === "surface" ? surfaceHttp : quickHttp, ENDPOINTS, {
    baseUrl: api.getBaseUrl() ?? "",
  });
}

/**
 * 会随语言变的端点的 `locale` 入参（边缘缓存按语言分键，ADR-0084）。计数 / 评论端点的描述符不收 locale，别往里放。
 */
export function localeInput(): { locale?: string } {
  const locale = predictionApiLocale.get();
  return locale === undefined ? {} : { locale };
}
