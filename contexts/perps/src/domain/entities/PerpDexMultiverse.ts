/**
 * 全 perp-dex multiverse 的一次取数结果（内核内部读模型，ADR-0107 Addendum）。
 *
 * `perpDexs` + `allPerpMetas` 这份载荷（实测 testnet 257 个 DEX / 916 个资产）只取一次，
 * 派生出两个投影：市场全集与逐 DEX 抵押 token 映射。两者的**完整性策略不同**——
 * 见 {@link PerpDexMultiverse.dexRosterComplete}。
 *
 * 不从 context 的 `.` 门导出：消费它的两个 hook 对外形状不变，Published Language 不动。
 */
import type { PerpMarket } from "./PerpMarket";

export interface PerpDexMultiverse {
  /** 市场全集（fail-soft：DEX 名单残缺时仍发布能确定归属的市场，至少含主 DEX）。 */
  readonly markets: ReadonlyArray<PerpMarket>;
  /**
   * 逐 DEX 的 universe coin 名，**按 wire 下标**排列、含 delisted；key `""` = 主 DEX。
   * WS `allDexsAssetCtxs` 帧只带 dex 名 + ctx 数组，靠它按下标 join 出 coin（ADR-0152）。
   * 同序断裂而拿不到 dex 名的 meta 不进表。
   */
  readonly universeCoinsByDex: ReadonlyMap<string, ReadonlyArray<string>>;
  /** 逐 DEX 抵押 token；key `""` = 主 DEX。 */
  readonly collateralTokens: ReadonlyMap<string, number>;
  /**
   * DEX 名单是否完整——两条与关系：
   * 1. 本次 `perpDexs` 调用成功（没走 fail-soft 兜底）；
   * 2. 每个 `index > 0` 且 meta 非 null 的项都解析到了 dex 名（同序未断裂）。
   *
   * 为 false 时 `collateralTokens` 是**残缺**的，风险聚合不可发布（fail-closed）——
   * 拿残缺 map 的 keys 去判「全部 DEX 的风险帧都到齐了」会把部分聚合当完整发布。
   * 市场列表不受此约束，照发。
   */
  readonly dexRosterComplete: boolean;
}
