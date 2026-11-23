/**
 * 选择器展示的现货市值口径（官方 CoinSelector 同口径，ADR-0179）：
 * CoinGecko 覆盖值优先 → 官方隐藏名单不显示 → 自算值超过 `1e11` 不显示 → 自算值。
 */
import BigNumber from "bignumber.js";

const MARKET_CAP_UPPER_BOUND = new BigNumber("1e11");

// app.hyperliquid.xyz `CoinSelector.provider-DaPIEVCZ.js`（2026-08-29）反编译结果：48 项。
const HIDDEN_MARKET_CAP_BASES = new Set(
  "AXL.AAVE0.AVAX0.EX.FEUSD.LINK0.LTHREE.MNT.NEAR.PEG.PENGU.QQQM.REI.SLAY.SOLV.SPX.SPCXD.THBILL.USDE.USDH.USDHL.USDT.USDXL.USH.USR.XAUT.SEDA.BZEC.KHYPE.MON.MOVE.STABLE.SOON.BNB0.AZTEC.QONE.SEI.BASED.DIME.HMT.NIL.LMTS.DRV.MUX.NVDAX.SKHYX.QQQX.SPYX".split(
    ".",
  ),
);

/** base L1 名（大写）→ 覆盖市值。 */
export type SpotMarketCapOverrides = ReadonlyMap<string, BigNumber>;
export const EMPTY_SPOT_MARKET_CAP_OVERRIDES: SpotMarketCapOverrides = new Map();

/** 某 base 命中的覆盖值（键按大写比）；增量缓存只比这一项，整表换新不牵连未命中的行。 */
export function spotMarketCapOverrideOf(
  base: string,
  overrides: SpotMarketCapOverrides,
): BigNumber | undefined {
  return overrides.get(base.toUpperCase());
}

/**
 * @param base `SpotMarket.name`（base L1 名）。
 * @param computed 自算市值（markPx × circulatingSupply）；ctx 未到为 `null`。
 * @returns 要展示的市值；`null` = 不显示。
 */
export function displayedSpotMarketCap(
  base: string,
  computed: BigNumber | null,
  overrides: SpotMarketCapOverrides,
): BigNumber | null {
  const override = spotMarketCapOverrideOf(base, overrides);
  if (override !== undefined) return override;
  if (HIDDEN_MARKET_CAP_BASES.has(base) || computed?.gt(MARKET_CAP_UPPER_BOUND)) return null;
  return computed;
}

/** 绑定一张覆盖表的展示口径（选择器行投影逐行调；增量缓存按 `overrideOf` 比较命中项）。 */
export interface SpotMarketCapDisplay {
  /** 某 base 命中的覆盖值（键按大写比）。 */
  readonly overrideOf: (base: string) => BigNumber | undefined;
  /** 要展示的市值；`null` = 不显示（口径见 {@link displayedSpotMarketCap}）。 */
  readonly displayedOf: (base: string, computed: BigNumber | null) => BigNumber | null;
}

const displays = new WeakMap<SpotMarketCapOverrides, SpotMarketCapDisplay>();

/** 覆盖表 → 展示口径；按表身份缓存，表不换则返回同一对象（下游 memo / 增量缓存可按身份比）。 */
export function spotMarketCapDisplayOf(overrides: SpotMarketCapOverrides): SpotMarketCapDisplay {
  const cached = displays.get(overrides);
  if (cached) return cached;
  const display: SpotMarketCapDisplay = {
    overrideOf: (base) => spotMarketCapOverrideOf(base, overrides),
    displayedOf: (base, computed) => displayedSpotMarketCap(base, computed, overrides),
  };
  displays.set(overrides, display);
  return display;
}
