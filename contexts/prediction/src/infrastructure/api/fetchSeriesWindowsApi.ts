/**
 * fetchSeriesWindowsApi — 客户端**打自家 BFF** `/api/prediction/v1/updown/windows`（票 03）。
 *
 * 🔴 **只传锚 slug + cadence，不传 slug 数组**：那组兄弟窗由服务端自己算（B3——接受调用方传数组
 * 就是开放转发器）。这层只负责构 URL + 把线格式归一成 `WindowInstance[]`；参数白名单与上游调用
 * 在 BFF 里（`apps/server/src/routes/prediction/predictionRoutes.ts`）。
 * BFF 打哪个 origin 由调用方传入平台运行时的 `api`（ADR-0083 D8），未注入 = 同源。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import type { WindowInstance } from "../../domain/value-objects/seriesWindows";
import { predictionClient } from "./predictionContractClient";

export interface FetchSeriesWindowsApiParams {
  /** 本页那个窗口的 slug（Anchor instance）。 */
  readonly slug: string;
  /** cadence facet slug（`5M`/`15M`/`1H`/`4h`/`daily`）。 */
  readonly cadence: string;
  readonly signal?: AbortSignal;
}

export async function fetchSeriesWindowsApi(
  api: ApiConfig,
  params: FetchSeriesWindowsApiParams,
): Promise<readonly WindowInstance[]> {
  const { slug, cadence, signal } = params;
  const body = await predictionClient(api, "quick").updownWindows(
    { slug, cadence },
    signal ? { signal } : {},
  );
  // 线格式经契约解析（四字段齐全、`outcome` 只会是 up / down / null）；`endMs` 非有限数的脏行剔除。
  return body.windows.filter((row) => row.slug !== "" && Number.isFinite(row.endMs));
}
