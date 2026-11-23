/**
 * 出入金金额规则（两壳共用，经 `/shell` 门）：报价、快捷比例档位、静默签名钱包到账桥入的就绪度。
 * 公式全在 domain（`fundingRouteQuote` / `depositAmountVerdict` / `fundingAmountForPercent` / `hasEnoughGas`），
 * 本文件只把它们投影成壳直接渲染的值（ADR-0009：UI 只格式化）。
 */
import type BigNumber from "bignumber.js";

import { hasEnoughGas } from "../../domain/deposit/depositGas";
import type { FundingDirection } from "../../domain/funding-capability/FundingCapability";
import {
  depositAmountVerdict,
  fundingRouteQuote,
  type FundingRouteQuote,
} from "../../domain/funding-quote/fundingRouteQuote";
import type { FundingRoute } from "../../domain/FundingRoute";
import { fundingAmountForPercent } from "../../domain/fundingRouteAmount";

/** route 的费用 / 最低额报价；`route` 为 null（route 解析中）或 CCTP 手续费未就绪 ⇒ null。 */
export function quoteFundingRoute(
  route: FundingRoute | null,
  direction: FundingDirection,
  cctpFeeUsdc: string | null,
): FundingRouteQuote | null {
  return route === null ? null : fundingRouteQuote(route, direction, cctpFeeUsdc);
}

/** 金额框快捷比例档位（Max = 100%，与前两档同一条截尾路径）。 */
export type FundingAmountPercent = 25 | 50 | 100;

/** 各档快捷填入值：按资产协议精度 `decimals` 向下截尾的容量份额（壳只 `.toFixed()` 序列化）。 */
export type FundingAmountPresets = Readonly<Record<FundingAmountPercent, BigNumber>>;

/** 容量未就绪（null）⇒ null，壳不出快捷档。 */
export function fundingAmountPresets(
  decimals: number,
  capacity: BigNumber | null,
): FundingAmountPresets | null {
  if (capacity === null) return null;
  return {
    25: fundingAmountForPercent(decimals, capacity, 25),
    50: fundingAmountForPercent(decimals, capacity, 50),
    100: fundingAmountForPercent(decimals, capacity, 100),
  };
}

/**
 * 静默签名钱包「到账桥入」的余额就绪度（SIGLA-1484）：
 * - `loading`    余额 / 报价未就绪
 * - `need-funds` USDC 不足最小充值额
 * - `need-gas`   USDC 够、ETH 不够付 gas
 * - `ready`      余额齐备
 */
export type DepositArrivalReadiness = "loading" | "need-funds" | "need-gas" | "ready";

/** 最低额走 `depositAmountVerdict`，gas 门槛走 `hasEnoughGas`。 */
export function depositArrivalReadiness({
  usdcBalance,
  ethBalance,
  quote,
}: {
  readonly usdcBalance: BigNumber | undefined;
  readonly ethBalance: BigNumber | undefined;
  /** null = 报价未就绪（CCTP 手续费读中）。 */
  readonly quote: FundingRouteQuote | null;
}): DepositArrivalReadiness {
  if (usdcBalance === undefined || ethBalance === undefined || quote === null) return "loading";
  if (!depositAmountVerdict(usdcBalance.toFixed(), quote, usdcBalance).canSubmit) {
    return "need-funds";
  }
  if (!hasEnoughGas(ethBalance)) return "need-gas";
  return "ready";
}
