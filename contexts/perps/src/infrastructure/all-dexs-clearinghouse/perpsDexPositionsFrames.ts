/**
 * `allDexsClearinghouseState` 帧 → 逐 DEX 持仓切片的**身份稳定**解码器（SIGLA-910）。
 *
 * 与风险切片解码器（`perpsDexAccountRiskFrames`）吃同一条共享订阅的同一个 raw 帧，口径对齐：
 * - 同一个 raw 帧扇出给多个订阅者 ⇒ 只解码一次。
 * - 某 DEX 的 wire 原值没变 ⇒ 沿用上一帧的切片对象；全部没变且名单同序 ⇒ 沿用上一帧的数组。
 *
 * 只产出**有持仓**的 DEX：全量帧带全部 Perp DEX（testnet 两百多个），绝大多数是空账户，
 * 为它们逐帧构造 AccountSummary 是纯浪费。
 */
import type { Address } from "@sigla/shared-kernel";

import { accountSummaryFromAccountState } from "../../domain/entities/AccountSummary";
import type { PerpsDexPositionsSlice } from "../../domain/entities/PerpsDexPositions";
import { mapAccountState, type SdkClearinghouseState } from "../accountMappers";

export type SdkAllDexsClearinghouseStatesFull = ReadonlyArray<
  readonly [string, SdkClearinghouseState]
>;

export type PerpsDexPositionsDecoder = (
  states: SdkAllDexsClearinghouseStatesFull,
) => ReadonlyArray<PerpsDexPositionsSlice>;

/** 切片读到的全部 wire 字段；`time` 每帧都变，故不整对象序列化。 */
function positionsWireKey(state: SdkClearinghouseState): string {
  return JSON.stringify([
    state.marginSummary,
    state.crossMarginSummary,
    state.crossMaintenanceMarginUsed,
    state.withdrawable,
    state.assetPositions,
  ]);
}

interface DecodedDex {
  readonly key: string;
  readonly slice: PerpsDexPositionsSlice;
}

/** 一个地址一份：解码器记着上一帧，跨帧沿用没变的切片。 */
export function createPerpsDexPositionsDecoder(addr: Address): PerpsDexPositionsDecoder {
  let lastStates: SdkAllDexsClearinghouseStatesFull | undefined;
  let lastSlices: ReadonlyArray<PerpsDexPositionsSlice> | undefined;
  let byDex = new Map<string, DecodedDex>();

  return (states) => {
    if (states === lastStates && lastSlices !== undefined) return lastSlices;

    const nextByDex = new Map<string, DecodedDex>();
    const slices: PerpsDexPositionsSlice[] = [];
    for (const [dex, state] of states) {
      if (state.assetPositions.length === 0) continue;
      const key = positionsWireKey(state);
      const previous = byDex.get(dex);
      const decoded =
        previous !== undefined && previous.key === key
          ? previous
          : {
              key,
              slice: { dex, account: accountSummaryFromAccountState(mapAccountState(addr, state)) },
            };
      nextByDex.set(dex, decoded);
      slices.push(decoded.slice);
    }

    const unchanged =
      lastSlices !== undefined &&
      lastSlices.length === slices.length &&
      slices.every((slice, index) => lastSlices?.[index] === slice);
    byDex = nextByDex;
    lastStates = states;
    if (!unchanged) lastSlices = slices;
    return lastSlices ?? slices;
  };
}
