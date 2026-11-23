/**
 * CoreTokenSendAsset —— Core Token Send（HyperCore 内部转账）的可发资产描述与金额规则。
 *
 * 一个 asset 就是「哪条腿上的哪个 token」：`dex` 决定 wire 上的 sourceDex / destinationDex，
 * `hyperliquidToken` 决定 `token`，`decimals` 决定金额量化精度。两条腿：
 *   - Spot 腿：`dex = "spot"`，token 为 `<l1Name>:<tokenId>`，精度 = 该 token 的 `weiDecimals`；
 *   - Perps 腿：`dex = ""`（默认 USDC perp DEX），token 逐字 `"USDC"`，精度固定 2 位。
 *
 * 与 `CoreEvmTransferAsset` 的区别：本能力不要求 token 链接 HyperEVM，因此不消费
 * `evmContract`；system address 只用来做「跨币打 system 地址」的目的地守卫（见
 * `coreTokenSendDestination`），不是转账目的地。
 *
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#send-asset
 */
import BigNumber from "bignumber.js";

import { isUnifiedBalanceMode, type AccountAbstractionMode } from "@sigla/account/server";
import { safeBN, type Address, type Numeric, type NumericInput } from "@sigla/shared-kernel";

import { deriveCoreEvmSystemAddress, HYPE_SYSTEM_ADDRESS } from "../CoreEvmTransferAsset";

/** 官方 Send Tokens 模态框的账户档位。 */
export type CoreTokenSendLeg = "perps" | "spot";

/** Perps 腿的金额精度：USDC 在 perp 侧恒 2 位小数（官方口径）。 */
const PERPS_DECIMALS = 2;

export interface CoreTokenSendAssetInput {
  /** L1 名：拼 `hyperliquidToken`。 */
  readonly name: string;
  /** Spot Token Display Name（ADR-0167）；缺省 = L1 名。 */
  readonly displayName?: string;
  readonly tokenIndex: number;
  readonly tokenId: string;
  /** token 的最小单位精度（webData2 / spotMeta 的 `weiDecimals`），非下单 szDecimals。 */
  readonly weiDecimals: number;
  readonly isHyperEvmNative: boolean;
}

export interface CoreTokenSendAsset {
  /** L1 名（协议身份）。 */
  readonly name: string;
  /** 展示名（spot 腿 = Spot Token Display Name；perps 腿 = `USDC`）；只进渲染。 */
  readonly displayName: string;
  /** `sendAsset.token` 逐字取值。 */
  readonly hyperliquidToken: string;
  /** `sendAsset` 的 sourceDex / destinationDex——本能力只在同一 dex 内转给别人，两者恒相同。 */
  readonly dex: "spot" | "";
  /** 金额向下量化到几位小数。 */
  readonly decimals: number;
  /** 该 token 自己的 HyperEVM system address，仅供目的地守卫比对；Perps 腿没有，为 null。 */
  readonly systemAddress: Address | null;
}

/** Spot 腿资产：额外带 token index，供壳按 token 现读余额行。 */
export interface CoreTokenSendSpotAsset extends CoreTokenSendAsset {
  readonly tokenIndex: number;
  readonly dex: "spot";
  readonly systemAddress: Address;
}

export type CoreTokenSendAmountIssue = "empty" | "nan" | "non-positive" | "exceeds-balance";

/** 元数据不足以安全转账（精度非法）时返回 null——壳据此让入口保持不可用。 */
export function createCoreTokenSendAsset(
  input: CoreTokenSendAssetInput,
): CoreTokenSendSpotAsset | null {
  if (!Number.isInteger(input.weiDecimals) || input.weiDecimals < 0) return null;
  if (!Number.isSafeInteger(input.tokenIndex) || input.tokenIndex < 0) return null;
  if (input.name.length === 0 || input.tokenId.length === 0) return null;
  return {
    name: input.name,
    displayName: input.displayName ?? input.name,
    tokenIndex: input.tokenIndex,
    hyperliquidToken: `${input.name}:${input.tokenId}`,
    dex: "spot",
    decimals: input.weiDecimals,
    systemAddress: input.isHyperEvmNative
      ? HYPE_SYSTEM_ADDRESS
      : deriveCoreEvmSystemAddress(input.tokenIndex),
  };
}

/**
 * Perps 腿只有一种可发资产：默认 USDC perp DEX 上的 USDC，无需任何 spot 元数据。
 * `systemAddress` 为 null——Core ↔ HyperEVM 的桥只认 spot 余额，perps 侧打给任何 system
 * address 都是丢币，故守卫一律拦下。
 *
 * ⚠️ 这一条是**我方守卫，不是官方 parity**：官方 bundle 里没有对应实现，我们也没实测过
 * perps → system address 会发生什么。裁决（SIGLA-415）是宁可多拦——丢币不可逆，而误拦的
 * 代价只是一个几乎没人会输入的地址。要推翻它，需要的证据是官方对同一目的地放行的实测，
 * 不是「文档没写所以不该拦」。
 */
export function createCoreTokenSendPerpsAsset(): CoreTokenSendAsset {
  return {
    name: "USDC",
    displayName: "USDC",
    hyperliquidToken: "USDC",
    dex: "",
    decimals: PERPS_DECIMALS,
    systemAddress: null,
  };
}

/**
 * 可选档位随账户模式收敛：统一余额口径（unifiedAccount / portfolioMargin）下 perps 与 spot
 * 不再是两个可分别持币的口袋，只留单档（强制 Spot 腿）；分离账户才暴露双档。
 * 模式尚未读到（`undefined`）时按单档处理——多出来的那一档等模式落地再出现，好过让统一账户
 * 用户先看到一个在他账户里不存在的区分。
 */
export function coreTokenSendLegsFor(
  mode: AccountAbstractionMode | undefined,
): readonly CoreTokenSendLeg[] {
  return mode === undefined || isUnifiedBalanceMode(mode) ? ["spot"] : ["perps", "spot"];
}

/**
 * 可用额度 = `total − hold`，clamp 非负后向下量化到该腿的精度。
 * Spot 腿的 hold 官方口径是 `spotHold ?? hold`（口径选择在读模型侧完成，这里只收最终 hold）；
 * Perps 腿的 total 是 `withdrawable`、无 hold 概念，传零。
 */
export function coreTokenSendMaximum(
  asset: CoreTokenSendAsset,
  total: Numeric,
  hold: Numeric,
): BigNumber {
  const available = safeBN(total).minus(safeBN(hold));
  return BigNumber.maximum(available, 0).decimalPlaces(asset.decimals, BigNumber.ROUND_DOWN);
}

function parseAmount(value: NumericInput): BigNumber | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = BigNumber.isBigNumber(value) ? value : new BigNumber(value);
  return amount.isFinite() ? amount : null;
}

/** 提交守卫之一：金额合法且不超过可用额度（`maximum` 已是量化后的上限）。 */
export function validateCoreTokenSendAmount(
  asset: CoreTokenSendAsset,
  human: NumericInput,
  maximum: Numeric,
): CoreTokenSendAmountIssue | null {
  if (human === null || human === undefined || human === "") return "empty";
  const amount = parseAmount(human);
  if (amount === null) return "nan";
  if (!amount.isGreaterThan(0)) return "non-positive";
  const quantized = amount.decimalPlaces(asset.decimals, BigNumber.ROUND_DOWN);
  if (quantized.isGreaterThan(safeBN(maximum))) return "exceeds-balance";
  return null;
}

/** wire 上的 `amount` 字符串：向下量化到该腿精度，无尾随零。 */
export function normalizeCoreTokenSendAmount(
  asset: CoreTokenSendAsset,
  human: NumericInput,
  maximum: Numeric,
): string {
  const issue = validateCoreTokenSendAmount(asset, human, maximum);
  if (issue !== null) throw new RangeError(`CoreTokenSendAsset: ${issue}`);
  return safeBN(human).decimalPlaces(asset.decimals, BigNumber.ROUND_DOWN).toFixed();
}
