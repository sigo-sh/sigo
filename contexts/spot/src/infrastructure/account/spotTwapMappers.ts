/**
 * spot TWAP 的 HL wire → DTO 映射（WS channel 与服务端 REST 读共用）。本模块不 import kernel 根 barrel，
 * `@sigla/spot/server` 门的 {@link SpotAccountActivityRepository} 才能经它解码（SIGLA-1823）。
 */
import type {
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
  SpotTwapStateDto,
} from "../../domain/account/SpotAccountDto";

/** twapStates 订阅项 / twapHistory 条目共形的 HL 原始状态。 */
export interface SdkTwapState {
  readonly coin: string;
  readonly side: "B" | "A";
  readonly sz: string;
  readonly executedSz: string;
  readonly executedNtl: string;
  readonly minutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  readonly timestamp: number;
}
export interface SdkTwapHistoryEntry {
  /** 创建时间（秒 since epoch）。 */
  readonly time: number;
  readonly state: SdkTwapState;
  readonly status:
    | { readonly status: "finished" | "activated" | "terminated" }
    | { readonly status: "error"; readonly description: string };
  readonly twapId?: number;
}
export interface SdkTwapSliceFill {
  readonly twapId: number;
  readonly fill: {
    readonly tid: number;
    readonly oid: number;
    readonly coin: string;
    readonly side: "B" | "A";
    readonly px: string;
    readonly sz: string;
    readonly time: number;
    readonly fee: string;
    readonly feeToken: string;
    readonly hash: string;
  };
}

/**
 * HL TWAP 状态 → spot DTO。TWAP 三个 channel 都是**用户级**（同时含 perp 与 spot 母单），
 * spot 侧按 `classifyMarket(coin) === "spot"` 切出自己的那半，避免误套 perp market identity。
 * 现货无仓位语义，`reduceOnly` 不进 spot 读模型。
 */
export function mapSpotTwapState(raw: SdkTwapState): SpotTwapStateDto {
  return {
    coin: raw.coin,
    side: raw.side === "B" ? "buy" : "sell",
    sz: raw.sz,
    executedSz: raw.executedSz,
    executedNtl: raw.executedNtl,
    minutes: raw.minutes,
    randomize: raw.randomize,
    timestamp: raw.timestamp,
  };
}

export function mapSpotTwapHistoryEntry(raw: SdkTwapHistoryEntry): SpotTwapHistoryEntry {
  const status = raw.status.status;
  return {
    // HL twapHistory 的 time 是秒级，统一转 ms（对齐其余时间戳口径）。
    time: raw.time * 1000,
    state: mapSpotTwapState(raw.state),
    status,
    ...(status === "error" && "description" in raw.status
      ? { errorDescription: raw.status.description }
      : {}),
    ...(raw.twapId !== undefined ? { twapId: raw.twapId } : {}),
  };
}

export function mapSpotTwapSliceFill(raw: SdkTwapSliceFill): SpotTwapSliceFillDto {
  const fill = raw.fill;
  return {
    twapId: raw.twapId,
    tid: fill.tid,
    oid: fill.oid,
    coin: fill.coin,
    side: fill.side === "B" ? "buy" : "sell",
    px: fill.px,
    sz: fill.sz,
    timestamp: fill.time,
    fee: fill.fee,
    feeToken: fill.feeToken,
    hash: fill.hash,
  };
}
