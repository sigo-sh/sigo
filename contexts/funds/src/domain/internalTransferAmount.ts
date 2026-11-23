import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

/** USDC 在 HL usdClassTransfer 上的协议精度：输入按此向下截断，快捷比例也按此量化。 */
export const INTERNAL_TRANSFER_USDC_DECIMALS = 6;

export type InternalTransferAmountIssue = "empty" | "nan" | "non-positive" | "exceeds-balance";

export class InvalidInternalTransferAmountError extends Error {
  override readonly name = "InvalidInternalTransferAmountError";
  readonly amount: string;
  readonly availableBalance: string;
  readonly reason: Exclude<InternalTransferAmountIssue, "empty">;

  constructor(
    amount: string,
    availableBalance: string,
    reason: Exclude<InternalTransferAmountIssue, "empty">,
  ) {
    super(
      reason === "nan"
        ? `Invalid transfer amount: "${amount}"`
        : reason === "non-positive"
          ? `Transfer amount ${amount} must be greater than zero`
          : `Transfer amount ${amount} exceeds available balance ${availableBalance} USDC`,
    );
    this.amount = amount;
    this.availableBalance = availableBalance;
    this.reason = reason;
  }
}

function parseAmount(value: NumericInput): BigNumber | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = BigNumber.isBigNumber(value) ? value : new BigNumber(value);
  return amount.isFinite() ? amount : null;
}

export function validateInternalTransferAmount(
  human: NumericInput,
  availableBalance: Numeric,
): InternalTransferAmountIssue | null {
  if (human === null || human === undefined || human === "") return "empty";
  const amount = parseAmount(human);
  if (amount === null) return "nan";
  const normalizedAmount = amount.decimalPlaces(
    INTERNAL_TRANSFER_USDC_DECIMALS,
    BigNumber.ROUND_DOWN,
  );
  if (!normalizedAmount.isGreaterThan(0)) return "non-positive";
  if (amount.isGreaterThan(safeBN(availableBalance))) return "exceeds-balance";
  return null;
}

export function assertInternalTransferAmount(
  human: NumericInput,
  availableBalance: Numeric,
): BigNumber {
  const issue = validateInternalTransferAmount(human, availableBalance);
  if (issue !== null) {
    throw new InvalidInternalTransferAmountError(
      String(human ?? ""),
      safeBN(availableBalance).toFixed(),
      issue === "empty" ? "nan" : issue,
    );
  }
  return safeBN(human).decimalPlaces(INTERNAL_TRANSFER_USDC_DECIMALS, BigNumber.ROUND_DOWN);
}

/** Perps / Spot 两侧 USDC 余额（Perps = 可提 withdrawable，Spot = 可用 available）。 */
export interface InternalTransferBalances {
  readonly perps: BigNumber;
  readonly spot: BigNumber;
}

/**
 * 划转后的两侧余额预览（弹窗 summary 的 Perps / Spot balance after）。
 *
 * 输入按协议 6dp 向下截断；空 / 非法 / 非正输入按 0；超额输入按转出侧可用额封顶——
 * 超额本身由 {@link validateInternalTransferAmount} 拦住提交，预览不画出负余额。
 */
export function previewInternalTransferBalances(
  human: NumericInput,
  direction: "spot-to-perps" | "perps-to-spot",
  balances: InternalTransferBalances,
): InternalTransferBalances {
  const parsed =
    parseAmount(human)?.decimalPlaces(INTERNAL_TRANSFER_USDC_DECIMALS, BigNumber.ROUND_DOWN) ??
    new BigNumber(0);
  const source = direction === "perps-to-spot" ? balances.perps : balances.spot;
  const moved = BigNumber.max(0, BigNumber.min(parsed, source));
  return direction === "perps-to-spot"
    ? { perps: balances.perps.minus(moved), spot: balances.spot.plus(moved) }
    : { perps: balances.perps.plus(moved), spot: balances.spot.minus(moved) };
}
