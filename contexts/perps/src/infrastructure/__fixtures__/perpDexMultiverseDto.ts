/** 测试摆设：按「每个 DEX 一组 coin」拼 {@link PerpDexMultiverseDto}，dexIndex 取数组下标。 */
import type { PerpDexMultiverseDto, PerpUniverseItemDto } from "../catalog/perpDexMultiverseDto";

export interface PerpDexFixture {
  readonly perpDex: string | null;
  readonly collateralToken?: number;
  readonly universe: ReadonlyArray<
    Pick<PerpUniverseItemDto, "name"> & Partial<Omit<PerpUniverseItemDto, "name">>
  >;
}

export function perpDexMultiverseDto(
  dexes: ReadonlyArray<PerpDexFixture>,
  dexRosterComplete = true,
): PerpDexMultiverseDto {
  return {
    dexes: dexes.map((dex, dexIndex) => ({
      perpDex: dex.perpDex,
      dexIndex,
      collateralToken: dex.collateralToken ?? 0,
      universe: dex.universe.map((u) => ({ szDecimals: 2, maxLeverage: 20, ...u })),
      marginTables: [],
    })),
    dexRosterComplete,
  };
}
