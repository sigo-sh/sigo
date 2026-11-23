/**
 * `allDexsClearinghouseState` 帧 → 风险切片的**身份稳定**解码器（SIGLA-909）。
 *
 * 下游的账户摘要投影以输入身份判「要不要重算」（ADR-0129 决策 3）。这条帧一次带全部 Perp DEX
 * （testnet 两百多个），旧实现在每个订阅者的 handler 里各解码一遍、每帧都交出新数组：
 * 同屏两个订阅者手里的数组身份不同，按地址共享的投影器被来回顶掉，每次 render 都全量重算。
 *
 * 两层身份守恒（同 ADR-0151 决策 1「比较输入取 wire 原值」）：
 * - 同一个 raw 帧扇出给多个订阅者 ⇒ 只解码一次，大家拿同一个数组。
 * - 某 DEX 的风险字段 wire 原值没变 ⇒ 沿用上一帧的切片对象；全部没变且名单同序 ⇒ 沿用上一帧的数组。
 *   比较在构造 BigNumber 之前做，没变的 DEX 零分配。
 */
import type { PerpsDexAccountRiskSlice } from "../../domain/entities/PerpsAccountRiskSlice";
import { mapPerpsDexAccountRiskSlice } from "../accountMappers";

type SdkDexState = Parameters<typeof mapPerpsDexAccountRiskSlice>[1];

export type SdkAllDexsClearinghouseStates = ReadonlyArray<readonly [string, SdkDexState]>;

export type PerpsDexAccountRiskDecoder = (
  states: SdkAllDexsClearinghouseStates,
) => ReadonlyArray<PerpsDexAccountRiskSlice>;

/**
 * 切片读到的全部 wire 字段拼成的比较键。新增切片字段时必须同步进来——漏了就是「wire 变了切片不变」。
 */
function riskWireKey(state: SdkDexState): string {
  const parts = [
    state.marginSummary.accountValue,
    state.marginSummary.totalNtlPos,
    state.crossMarginSummary.accountValue,
    state.crossMarginSummary.totalNtlPos,
    state.crossMaintenanceMarginUsed,
    state.withdrawable,
  ];
  for (const { position } of state.assetPositions) {
    parts.push(position.coin, position.leverage.type, position.marginUsed, position.unrealizedPnl);
  }
  return parts.join("|");
}

interface DecodedDex {
  readonly key: string;
  readonly slice: PerpsDexAccountRiskSlice;
}

/** 一个地址一份：解码器记着上一帧，跨帧沿用没变的切片。 */
export function createPerpsDexAccountRiskDecoder(): PerpsDexAccountRiskDecoder {
  let lastStates: SdkAllDexsClearinghouseStates | undefined;
  let lastSlices: ReadonlyArray<PerpsDexAccountRiskSlice> | undefined;
  let byDex = new Map<string, DecodedDex>();

  return (states) => {
    if (states === lastStates && lastSlices !== undefined) return lastSlices;

    const nextByDex = new Map<string, DecodedDex>();
    let unchanged = lastSlices !== undefined && lastSlices.length === states.length;
    const slices = states.map(([dex, state], index) => {
      const key = riskWireKey(state);
      const previous = byDex.get(dex);
      const decoded =
        previous !== undefined && previous.key === key
          ? previous
          : { key, slice: mapPerpsDexAccountRiskSlice(dex, state) };
      nextByDex.set(dex, decoded);
      if (lastSlices?.[index] !== decoded.slice) unchanged = false;
      return decoded.slice;
    });

    byDex = nextByDex;
    lastStates = states;
    if (!unchanged || lastSlices === undefined) lastSlices = slices;
    return lastSlices;
  };
}
