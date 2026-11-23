/**
 * predictedFundings 一次性快照解码 → Funding Comparison 读模型 DTO（SIGLA-1368）。
 *
 * 落盘单元是 DTO（JSON 往返安全）：wire 元组按 venue 名具名映射成固定字段，不保留原始
 * `[venue, data][]` 形状。不认识的 venue 直接忽略；`fundingIntervalHours` 缺失或
 * 该 venue 返回 `null` 都视为**整条无数据**，不去猜测结算周期（Binance 同币种在 4h/8h 都见过）。
 */

/** HL `/info predictedFundings` 的单个 venue 数据项（最小结构，不绑 SDK valibot 类型）。 */
interface PredictedFundingVenueWire {
  readonly fundingRate: string;
  readonly nextFundingTime: number;
  readonly fundingIntervalHours?: number;
}

/** `[coin, [[venue, data | null], ...]]` 的单项。 */
export type PredictedFundingsWireRow = readonly [
  coin: string,
  venues: ReadonlyArray<readonly [venue: string, data: PredictedFundingVenueWire | null]>,
];

export type PredictedFundingsWire = ReadonlyArray<PredictedFundingsWireRow>;

/** HL wire venue 名 → 本 context 的具名字段（SIGLA-1368 wire 表实测）。 */
const VENUE_KEYS = {
  HlPerp: "hl",
  BinPerp: "binance",
  BybitPerp: "bybit",
} as const satisfies Readonly<Record<string, "hl" | "binance" | "bybit">>;

export interface PredictedFundingVenueDto {
  readonly fundingRate: string;
  readonly fundingIntervalHours: number;
}

export interface PredictedFundingRowDto {
  readonly coin: string;
  readonly hl?: PredictedFundingVenueDto;
  readonly binance?: PredictedFundingVenueDto;
  readonly bybit?: PredictedFundingVenueDto;
}

export type PredictedFundingsDto = ReadonlyArray<PredictedFundingRowDto>;

function decodeVenue(data: PredictedFundingVenueWire | null): PredictedFundingVenueDto | undefined {
  if (data === null) return undefined;
  if (data.fundingIntervalHours === undefined) return undefined;
  return { fundingRate: data.fundingRate, fundingIntervalHours: data.fundingIntervalHours };
}

export function decodePredictedFundingsDto(raw: PredictedFundingsWire): PredictedFundingsDto {
  return raw.map(([coin, venues]) => {
    let hl: PredictedFundingVenueDto | undefined;
    let binance: PredictedFundingVenueDto | undefined;
    let bybit: PredictedFundingVenueDto | undefined;
    for (const [venue, data] of venues) {
      const key = VENUE_KEYS[venue as keyof typeof VENUE_KEYS] as
        "hl" | "binance" | "bybit" | undefined;
      if (key === undefined) continue; // 不认识的 venue 忽略（SIGLA-1368：只处理官方表里的三家）
      const decoded = decodeVenue(data);
      if (key === "hl") hl = decoded;
      else if (key === "binance") binance = decoded;
      else bybit = decoded;
    }
    return {
      coin,
      ...(hl === undefined ? {} : { hl }),
      ...(binance === undefined ? {} : { binance }),
      ...(bybit === undefined ? {} : { bybit }),
    };
  });
}
