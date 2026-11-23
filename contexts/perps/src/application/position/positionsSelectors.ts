/**
 * 仓位列表的纯选择器：可见持仓投影。
 * 表格行、tab 徽标与共享头 Close All 复用同一份投影，保证「平的就是看到的」。
 * Market / Side 等视图筛选由宿主在这份投影之上再做。
 */
import type { AccountSummary } from "../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { PerpsDexPositionsSlice } from "../../domain/entities/PerpsDexPositions";
import type { Position } from "../../domain/entities/Position";

/**
 * 跨全部 DEX 查某 coin 的持仓（SIGLA-1310）：逐 DEX 切片找第一个命中。
 * `dexes` 只含有持仓的 DEX（{@link PerpsDexPositionsSlice} 文档），故命中的切片即所属 DEX。
 */
export function findPositionInDexes(
  dexes: ReadonlyArray<PerpsDexPositionsSlice> | undefined,
  coin: string,
): Position | undefined {
  if (dexes === undefined) return undefined;
  for (const { account } of dexes) {
    const position = account.findPosition(coin);
    if (position) return position;
  }
  return undefined;
}

/** 一条最终可见的持仓（position + 其 market + 所属 DEX 账户切片），供表格、徽标与 Close All 共享。 */
export interface VisiblePosition {
  readonly position: Position;
  readonly market: PerpMarket;
  /**
   * 持仓**所属 DEX** 的账户切片（SIGLA-1076）：uPnL / ROE 等保证金视图要对着它算
   * （`MarginService.viewForPosition`）。HIP-3 DEX 各有独立保证金账户，不能借主 DEX 摘要。
   */
  readonly account: AccountSummary;
}

/**
 * 按 market 元数据把逐 DEX 持仓投影成最终可见持仓；两道口径一次收齐：
 * flat 仓（size 归零）剔除 → coin 查不到 market 的丢弃（无 assetIndex 不可下单）。
 * `byCoin` 须覆盖全部 DEX 的市场（`useAllPerpMarkets`），否则 HIP-3 行会被整条丢掉。
 */
export function projectVisiblePositions(
  dexes: ReadonlyArray<PerpsDexPositionsSlice>,
  byCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<VisiblePosition> {
  return dexes.flatMap(({ account }) =>
    account.positions
      .filter((p) => !p.isFlat)
      .flatMap((position) => {
        const market = byCoin.get(position.coin);
        return market ? [{ position, market, account }] : [];
      }),
  );
}
