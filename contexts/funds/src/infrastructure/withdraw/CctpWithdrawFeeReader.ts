import BigNumber from "bignumber.js";
import { createPublicClient, http } from "viem";

import type { CctpFundingRoute } from "../../domain/FundingRoute";

const CORE_DEPOSIT_WALLET_ABI = [
  {
    name: "calculateCrossChainWithdrawalFee",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "shouldForward", type: "bool" },
      { name: "destinationChainId", type: "uint32" },
    ],
    outputs: [{ name: "maxFee", type: "uint256" }],
  },
] as const;

type FeeRequest = (route: CctpFundingRoute) => Promise<unknown>;

async function readContract(route: CctpFundingRoute): Promise<unknown> {
  const client = createPublicClient({ transport: http(route.withdraw.feeSource.rpcUrl) });
  return client.readContract({
    address: route.withdraw.feeSource.coreDepositWalletAddress,
    abi: CORE_DEPOSIT_WALLET_ABI,
    functionName: "calculateCrossChainWithdrawalFee",
    args: [true, route.withdraw.destinationDomain],
  });
}

/** CoreDepositWallet 的自动 forwarding fee（human USDC）；异常值一律 fail closed。 */
export async function readCctpWithdrawFee(
  route: CctpFundingRoute,
  request: FeeRequest = readContract,
): Promise<BigNumber> {
  const raw = await request(route);
  if (typeof raw !== "bigint" || raw < 0n) {
    throw new Error("Invalid CoreDepositWallet fee response");
  }
  return new BigNumber(raw.toString()).shiftedBy(-route.withdraw.feeSource.decimals);
}
