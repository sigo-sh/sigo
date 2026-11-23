/**
 * perp-dex multiverse 的缓存单元（wire DTO）与它的记忆化实体投影（ADR-0169）。
 *
 * 缓存层只放 {@link PerpDexMultiverseDto}——`perpDexs` + `allPerpMetas` 按字段收窄后的纯 JSON，
 * JSON 往返安全（mobile 冷启持久化恢复的就是它）。`PerpMarket` class / `ReadonlyMap` 这些实体形状
 * 一律经 {@link projectPerpDexMultiverse} 现投影，按 DTO 引用记忆化：React Query 的 structural
 * sharing 在内容未变时保住 DTO 引用 ⇒ 每次**实际数据变化**全局只构造一次实体，跨 observer、
 * 跨 render 共享；WeakMap 随 DTO 被 GC 自动回收。
 *
 * 🔴 改本文件 DTO 形状 = 改 mobile 落盘格式：同步把 `apps/mobile/src/platform/query/queryPersistPolicy.ts`
 * 的 `QUERY_PERSIST_SCHEMA_VERSION` +1，否则旧落盘会以旧形状被恢复。
 */
import { buildMarginTiers, type HlMarginTables } from "../../domain/calculators/MMRCalculator";
import { hlAssetId } from "../../domain/entities/perpDexMarket";
import type { PerpDexMultiverse } from "../../domain/entities/PerpDexMultiverse";
import { PerpMarket } from "../../domain/entities/PerpMarket";

/** HL `meta.universe[i]` 收窄后的字段子集。 */
export interface PerpUniverseItemDto {
  readonly name: string;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated?: boolean;
  readonly isDelisted?: boolean;
  /** margin tier 表 id；≤ 50 时 id 本身即 maxLeverage（见 buildMarginTiers）。 */
  readonly marginTableId?: number;
  /** `"strictIsolated"` / `"noCross"` 等；pre-launch 判据依赖它（见 isPreLaunchMarket）。 */
  readonly marginMode?: string;
}

/** 一个 perp DEX 的 meta（已解析出 dex 名；同序断裂的项不进 DTO）。 */
export interface PerpDexDto {
  /** `null` = 主 DEX。 */
  readonly perpDex: string | null;
  /** `allPerpMetas` 下标——HIP-3 wire asset id 的组成部分（见 {@link hlAssetId}）。 */
  readonly dexIndex: number;
  /** 该 DEX 的抵押 token index（主 DEX 为 USDC）。 */
  readonly collateralToken: number;
  /** wire 顺序、含 delisted（`universeCoinsByDex` 按下标 join，不能先过滤）。 */
  readonly universe: ReadonlyArray<PerpUniverseItemDto>;
  readonly marginTables: HlMarginTables;
}

export interface PerpDexMultiverseDto {
  readonly dexes: ReadonlyArray<PerpDexDto>;
  /** 语义同 {@link PerpDexMultiverse.dexRosterComplete}。 */
  readonly dexRosterComplete: boolean;
}

const projections = new WeakMap<PerpDexMultiverseDto, PerpDexMultiverse>();

function projectUncached(dto: PerpDexMultiverseDto): PerpDexMultiverse {
  const markets: PerpMarket[] = [];
  const collateralTokens = new Map<string, number>();
  const universeCoinsByDex = new Map<string, ReadonlyArray<string>>();
  for (const dex of dto.dexes) {
    const key = dex.perpDex ?? "";
    collateralTokens.set(key, dex.collateralToken);
    universeCoinsByDex.set(
      key,
      dex.universe.map((u) => u.name),
    );
    dex.universe.forEach((u, i) => {
      // 主 DEX 的 delisted 保留（历史行为，下游自行过滤）；HIP-3 的 delisted 直接不发布。
      if (dex.perpDex !== null && (u.isDelisted ?? false)) return;
      const tiers =
        u.marginTableId === undefined
          ? undefined
          : buildMarginTiers({ marginTableId: u.marginTableId, marginTables: dex.marginTables });
      markets.push(
        new PerpMarket({
          coin: u.name,
          assetIndex: hlAssetId(dex.dexIndex, i),
          szDecimals: u.szDecimals,
          maxLeverage: u.maxLeverage,
          onlyIsolated: u.onlyIsolated ?? false,
          isDelisted: u.isDelisted ?? false,
          perpDex: dex.perpDex,
          marginMode: u.marginMode ?? null,
          ...(tiers ? { marginTiers: tiers } : {}),
        }),
      );
    });
  }
  return {
    markets,
    universeCoinsByDex,
    collateralTokens,
    dexRosterComplete: dto.dexRosterComplete,
  };
}

/** DTO → 实体投影；同一 DTO 引用恒返回同一实体引用（全局只构造一次）。 */
export function projectPerpDexMultiverse(dto: PerpDexMultiverseDto): PerpDexMultiverse {
  const cached = projections.get(dto);
  if (cached) return cached;
  const projected = projectUncached(dto);
  projections.set(dto, projected);
  return projected;
}
