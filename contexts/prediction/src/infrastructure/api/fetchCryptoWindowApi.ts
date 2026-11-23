/**
 * fetchCryptoWindowApi — 客户端**打自家代理** `/api/prediction/v1/crypto-price`（票 05）。
 *
 * 上游（官网私有 BFF）**零 CORS 头**，浏览器直连必 `TypeError: Failed to fetch` ⇒ 只能走我方代理。
 * 这层只负责构 URL + 解 DTO；参数白名单与上游调用在代理里（`apps/server/src/routes/prediction/predictionRoutes.ts`）。
 * 代理打哪个 origin 由调用方传入平台运行时的 `api`（ADR-0083 D8），未注入 = 同源。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import type { CryptoWindowDto } from "../crypto-window/fetchCryptoWindow";
import { predictionClient } from "./predictionContractClient";

export interface FetchCryptoWindowApiParams {
  /** 标的 ticker（`BTC`）。 */
  readonly symbol: string;
  /** 窗口 variant（`fiveminute` / `fifteen` / `hourly` / `daily`）。 */
  readonly variant: string;
  /** 窗口起点 ISO。 */
  readonly eventStartTime: string;
  /** 窗口终点 ISO。 */
  readonly endDate: string;
  readonly signal?: AbortSignal;
}

export async function fetchCryptoWindowApi(
  api: ApiConfig,
  params: FetchCryptoWindowApiParams,
): Promise<CryptoWindowDto> {
  const { symbol, variant, eventStartTime, endDate, signal } = params;
  const dto = await predictionClient(api, "quick").cryptoWindow(
    { symbol, variant, eventStartTime, endDate },
    signal ? { signal } : {},
  );

  return {
    openPrice:
      typeof dto.openPrice === "number" && Number.isFinite(dto.openPrice) ? dto.openPrice : null,
    closePrice:
      typeof dto.closePrice === "number" && Number.isFinite(dto.closePrice) ? dto.closePrice : null,
    completed: dto.completed === true,
    incomplete: dto.incomplete === true,
  };
}
