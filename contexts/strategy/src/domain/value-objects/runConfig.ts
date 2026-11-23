import BigNumber from "bignumber.js";
import { z } from "zod";

import { TIMEFRAMES } from "./timeframe";

// 运行配置（CONTEXT.md「运行配置」/ spec §1）：一次回测或一个部署各自选定的标的、周期、杠杆、初始资金、参数取值与成本假设。
// 不属于策略版本，改它不产生新版本。金额 / 费率用十进制字符串（进账本层直接转 BigNumber，铁律 3）。

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

/** HL perp 基础档 taker 费率 0.045%：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees */
export const HL_BASE_TAKER_FEE_RATE = "0.00045";

/**
 * HL perp 各档 taker 费率（不含质押折扣），回测表单的「Fee tier」菜单用（SIGLA-1883）。档位按近 14 天加权成交量：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees （2026-11-09 核对）。
 */
export const HL_PERP_TAKER_FEE_TIERS = [
  { tier: 0, volume: null, takerFeeRate: "0.00045" },
  { tier: 1, volume: "5000000", takerFeeRate: "0.0004" },
  { tier: 2, volume: "25000000", takerFeeRate: "0.00035" },
  { tier: 3, volume: "100000000", takerFeeRate: "0.0003" },
  { tier: 4, volume: "500000000", takerFeeRate: "0.00028" },
  { tier: 5, volume: "2000000000", takerFeeRate: "0.00026" },
  { tier: 6, volume: "7000000000", takerFeeRate: "0.00024" },
] as const satisfies readonly {
  readonly tier: number;
  /** 档位门槛（近 14 天加权成交量 > 它，USD）；基础档为 null。 */
  readonly volume: string | null;
  readonly takerFeeRate: string;
}[];

/** 费率落在 HL 档位表里的哪一档（运行配置的费用一行写「Tier n」）；不在表里为 null（壳写百分数）。 */
export function perpTakerFeeTierOf(rate: string): number | null {
  return HL_PERP_TAKER_FEE_TIERS.find((item) => item.takerFeeRate === rate)?.tier ?? null;
}

/** 默认滑点（bps）。spec 只要求可调，取值是产品默认，不是协议事实。 */
export const DEFAULT_SLIPPAGE_BPS = 5;

/** 默认初始资金（USDC），与模拟部署默认值一致（spec §5）。 */
export const DEFAULT_INITIAL_CAPITAL = "10000";

/** 是不是非负十进制字符串（同 `decimalString` 的格式；App 表单校验用，SIGLA-2053）。 */
export function isDecimalString(value: string): boolean {
  return DECIMAL.test(value);
}

/** 非负十进制字符串（金额、费率、百分比都用它进 BigNumber）。 */
export const decimalString = (message: string) =>
  z.string().regex(DECIMAL, message).max(32, message);

export const RunCostsSchema = z.strictObject({
  /** 市价单滑点（整数 bps）：买单成交价上浮、卖单下调。 */
  slippageBps: z.number().int().min(0).max(500).default(DEFAULT_SLIPPAGE_BPS),
  /** HL 手续费率（taker；默认基础档，用户可改成自己的档位）。Sigla builder fee 另计、不可改。 */
  hlFeeRate: decimalString("hlFeeRate must be a decimal string")
    .refine((value) => new BigNumber(value).lte("0.01"), "hlFeeRate must be at most 0.01")
    .default(HL_BASE_TAKER_FEE_RATE),
});

/** 参数取值：键 = 脚本里 `input.*` 的标题；缺省用声明的默认值。 */
export const ParamValuesSchema = z.record(
  z.string().min(1).max(64),
  z.union([z.number(), z.boolean()]),
);

export const RunConfigSchema = z.strictObject({
  /** HL 主 DEX perp 名（`meta.universe[].name`），如 `BTC`、`kPEPE`。 */
  coin: z.string().regex(/^[A-Za-z0-9]{1,20}$/, "coin must be a main-DEX perp name"),
  interval: z.enum(TIMEFRAMES),
  /** 整数杠杆；不得超过该资产的 `maxLeverage`（回测时按行情归档里的市场参数校验）。 */
  leverage: z.number().int().min(1).max(50),
  initialCapital: decimalString("initialCapital must be a decimal string")
    .refine((value) => new BigNumber(value).gt(0), "initialCapital must be positive")
    .default(DEFAULT_INITIAL_CAPITAL),
  params: ParamValuesSchema.default({}),
  costs: RunCostsSchema.default({
    slippageBps: DEFAULT_SLIPPAGE_BPS,
    hlFeeRate: HL_BASE_TAKER_FEE_RATE,
  }),
});

export type RunConfig = z.output<typeof RunConfigSchema>;
export type RunConfigInput = z.input<typeof RunConfigSchema>;
export type ParamValues = z.output<typeof ParamValuesSchema>;
