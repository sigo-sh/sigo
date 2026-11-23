/**
 * Funds Movement domain 种子 —— Universal Deposit/Withdraw。见 contexts/funds/CONTEXT.md。
 * 领域几乎不在 HL 协议面(编排外部 SDK + HL bridge/withdraw3);此处只定意图形态。
 */
import type { Address } from "@sigla/shared-kernel";

/** 资金渠道(Universal Modal 三档 + 法币)。 */
export type FundsChannel = "wallet" | "bridge" | "cex" | "fiat";

export interface DepositIntent {
  readonly channel: FundsChannel;
  readonly amountUsdc: string;
}

export interface WithdrawIntent {
  readonly destination: Address;
  readonly amountUsdc: string;
  readonly channel: FundsChannel;
}
