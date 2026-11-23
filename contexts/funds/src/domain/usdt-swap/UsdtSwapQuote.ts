/**
 * UsdtSwapQuote — ACL 归一化后的 LI.FI USDT→USDC quote（SIGLA-879）。
 *
 * 只保留执行与展示要用的字段；wire 解码与防篡改校验（链 / token / 收款方 / 额度 / value）在
 * `infrastructure/usdt-swap/LifiQuoteReader`。金额一律十进制字符串或最小单位 bigint，不落 number。
 * wire 形态见 `.scratch/multi-asset-funding/FINDINGS.md`「SIGLA-879 spike」。
 */
import type { Address } from "@sigla/shared-kernel";

export interface UsdtSwapTransaction {
  readonly to: Address;
  readonly data: `0x${string}`;
  readonly chainId: number;
  /** LI.FI 给的 gasLimit（hex），缺省交给钱包估算。 */
  readonly gas: `0x${string}` | null;
}

export interface UsdtSwapQuote {
  /** approve 精确额度 = swap 输入额（最小单位）。 */
  readonly fromAmountUnits: bigint;
  /** 预计到手 USDC（已扣 LI.FI 费，human 十进制串）。 */
  readonly toAmountUsdc: string;
  /** 滑点下限到手 USDC（human 十进制串）。 */
  readonly toAmountMinUsdc: string;
  /** 请求的滑点（小数，`"0.005"` = 0.5%）。 */
  readonly slippage: string;
  /** ERC-20 approve 的 spender（LI.FI Diamond）。 */
  readonly approvalAddress: Address;
  readonly transaction: UsdtSwapTransaction;
}
