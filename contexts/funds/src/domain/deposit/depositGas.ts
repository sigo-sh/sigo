/**
 * depositGas — embedded 自动桥的 gas 充足性判据（纯函数）。
 *
 * embedded 钱包自动签 `USDC→bridge` transfer 需 Arbitrum 原生 ETH 付 gas
 * （ADR-0043：本 builder client 无 gas 赞助，钱包须自带 ETH）。这里给「够不够 gas」
 * 的保守阈值与判定。全程 BigNumber（见根 CLAUDE.md §金融算术）。
 */
import { safeBN, type NumericInput } from "@sigla/shared-kernel";

/**
 * 自动桥所需的最小 ETH 余额（human 单位，保守阈值）。
 *
 * ⚠️ 当前为 **testnet 实测核对前的保守起步值**——一笔 Arbitrum ERC-20 transfer 的真实 gas
 * 远低于此，留足缓冲避免临界失败。确切门槛见 `.scratch/deposit-wallet-branches/issues/04`，
 * 禁凭记忆写死最终值。
 */
export const MIN_GAS_ETH = "0.0003";

/**
 * ETH 余额是否够付一笔自动桥 gas（`balance >= minGasEth`）。
 * 余额未知（null/undefined/空串）一律视作不够。
 */
export function hasEnoughGas(
  ethBalance: NumericInput,
  minGasEth: NumericInput = MIN_GAS_ETH,
): boolean {
  if (ethBalance === null || ethBalance === undefined || ethBalance === "") return false;
  return safeBN(ethBalance).isGreaterThanOrEqualTo(safeBN(minGasEth));
}
