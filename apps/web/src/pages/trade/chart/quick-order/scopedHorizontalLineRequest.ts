import type { ChartHorizontalLineRequest } from "@sigla/widgets/tradingview";

export interface ScopedHorizontalLineRequest {
  readonly coin: string;
  readonly line: ChartHorizontalLineRequest;
}

/** 图表只消费当前币种发起的画线请求。 */
export function resolveHorizontalLineRequest(
  request: ScopedHorizontalLineRequest | null,
  coin: string,
): ChartHorizontalLineRequest | null {
  return request?.coin === coin ? request.line : null;
}

export function clearHandledHorizontalLineRequest(
  request: ScopedHorizontalLineRequest | null,
  handledId: number,
): ScopedHorizontalLineRequest | null {
  return request?.line.id === handledId ? null : request;
}
