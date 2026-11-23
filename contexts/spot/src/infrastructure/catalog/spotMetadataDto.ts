/**
 * spot 元数据的缓存单元（wire DTO）与它的记忆化实体投影（ADR-0169）。
 *
 * 缓存层只放 {@link SpotMetadataDto}——全字段 string / number / boolean / null 的纯 JSON，
 * JSON 往返安全（mobile 冷启持久化恢复的就是它）。`SpotMarket` class 与 token → weiDecimals
 * 索引一律经 {@link projectSpotMetadata} 现投影，按 DTO 引用记忆化：同一 DTO 全局只构造一次，
 * 跨 observer、跨 render 共享；WeakMap 随 DTO 被 GC 自动回收。
 *
 * 🔴 改本文件 DTO 形状 = 改 mobile 落盘格式：同步把 `apps/mobile/src/platform/query/queryPersistPolicy.ts`
 * 的 `QUERY_PERSIST_SCHEMA_VERSION` +1，否则旧落盘会以旧形状被恢复。
 */
import type { Address } from "@sigla/shared-kernel";

import { SpotMarket, type SpotMarketFields } from "../../domain/entities/SpotMarket";

export interface SpotTokenEvmContract {
  readonly address: Address;
  readonly extraWeiDecimals: number;
}

export interface SpotTokenMetadata {
  /** HL L1 token 名（协议身份）；展示走 `displayName`。 */
  readonly name: string;
  /** Spot Token Display Name（网络相关，仓储里落成纯字段，ADR-0167）；未命中映射表 = `name`。只进渲染。 */
  readonly displayName: string;
  /** HL `spotMeta.tokens[i].fullName`（如 HYPE → `Hyperliquid`）；HL 回 null / 空串时缺省。 */
  readonly fullName?: string;
  readonly index: number;
  readonly tokenId: string;
  readonly szDecimals: number;
  readonly weiDecimals: number;
  readonly evmContract: SpotTokenEvmContract | null;
  readonly isHyperEvmNative: boolean;
}

/**
 * `SpotMarket` 的构造字段（纯原语，投影时 `new SpotMarket(fields)`）。
 *
 * 刻意**单独声明**而不是 `= SpotMarketFields` 别名：这是落盘契约，实体字段将来若加 `BigNumber`
 * 之类的非 JSON 类型，下面的 `satisfies` 会在编译期报错，而不是让落盘静默残废。
 */
export interface SpotMarketFieldsDto {
  readonly name: string;
  readonly tokenIdx: number;
  readonly assetIndex: number;
  readonly wsCoin: string;
  readonly szDecimals: number;
  readonly quote: string;
  readonly quoteTokenIdx: number;
  readonly tokenId: string;
  readonly isCanonical: boolean;
  readonly isStrict: boolean;
  /** base / quote 的 Spot Token Display Name（网络相关，仓储里落成纯字段，ADR-0167）。 */
  readonly baseDisplayName: string;
  readonly quoteDisplayName: string;
  readonly baseWeiDecimals: number;
}

export interface SpotMetadataDto {
  readonly markets: ReadonlyArray<SpotMarketFieldsDto>;
  readonly tokens: ReadonlyArray<SpotTokenMetadata>;
}

export interface SpotMetadata {
  readonly markets: ReadonlyArray<SpotMarket>;
  readonly tokens: ReadonlyArray<SpotTokenMetadata>;
  /** token index → weiDecimals。 */
  readonly tokenWeiDecimals: ReadonlyMap<number, number>;
}

const projections = new WeakMap<SpotMetadataDto, SpotMetadata>();

/** DTO → 实体投影；同一 DTO 引用恒返回同一实体引用（全局只构造一次）。 */
export function projectSpotMetadata(dto: SpotMetadataDto): SpotMetadata {
  const cached = projections.get(dto);
  if (cached) return cached;
  const projected: SpotMetadata = {
    markets: dto.markets.map((fields) => new SpotMarket(fields satisfies SpotMarketFields)),
    tokens: dto.tokens,
    tokenWeiDecimals: new Map(dto.tokens.map((token) => [token.index, token.weiDecimals])),
  };
  projections.set(dto, projected);
  return projected;
}
