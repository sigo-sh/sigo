/**
 * lifiCalldata — LI.FI Diamond 同链 swap calldata 的 ABI 解码断言（SIGLA-1398 包 H，SIGLA-881 前置）。
 *
 * quote 的 JSON 元数据（`action.toAddress` / `estimate.toAmountMin` / `fromAmount` …）与真正要签的
 * `transactionRequest.data` 是两份独立来源。LI.FI API 被劫持或返回异常时，calldata 里的 `_receiver` /
 * `_minAmountOut` 可以和 JSON 不一致，只校验 JSON 就是照签不误。所以这里把 calldata 解出来再对一遍。
 *
 * **fail closed**：selector 不在下面的已知集合里一律拒绝（不去猜新 facet 的参数含义）。已知集合 =
 * LI.FI `GenericSwapFacetV3` 的 ERC20→ERC20 两个入口 + `GenericSwapFacet` 的 `swapTokensGeneric`，
 * ABI 取自 LI.FI 合约源码（https://github.com/lifinance/contracts），selector 与 mainnet 只读 quote
 * 实测一致（`0x5fd9ae2e` = Multiple V3，见 `lifiQuote.mainnet.golden.json`）。
 * https://docs.li.fi/introduction/lifi-architecture/smart-contract-addresses
 */
import { decodeFunctionData, parseAbi } from "viem";

const LIFI_SWAP_ABI = parseAbi([
  "struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }",
  "function swapTokensSingleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, SwapData _swapData)",
  "function swapTokensMultipleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, SwapData[] _swapData)",
  "function swapTokensGeneric(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, SwapData[] _swapData)",
]);

export interface LifiSwapCalldata {
  readonly functionName: string;
  readonly receiver: string;
  readonly minAmountOut: bigint;
  /** 第一跳：从用户钱包扣的 token 与数量。 */
  readonly sendingAssetId: string;
  readonly fromAmount: bigint;
  /** 最后一跳：交到 `_receiver` 的 token。 */
  readonly receivingAssetId: string;
}

/** 解不出（未知 selector / 参数畸形 / 空 swapData）一律返回 `null`，调用方当作拒收。 */
export function decodeLifiSwapCalldata(data: `0x${string}`): LifiSwapCalldata | null {
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: LIFI_SWAP_ABI, data });
  } catch {
    return null;
  }
  const args = decoded.args as readonly unknown[];
  const receiver = args[3] as string;
  const minAmountOut = args[4] as bigint;
  const swapData = args[5] as LifiSwapStep | readonly LifiSwapStep[];
  const steps = Array.isArray(swapData)
    ? (swapData as readonly LifiSwapStep[])
    : [swapData as LifiSwapStep];
  const first = steps[0];
  const last = steps[steps.length - 1];
  if (first === undefined || last === undefined) return null;
  return {
    functionName: decoded.functionName,
    receiver,
    minAmountOut,
    sendingAssetId: first.sendingAssetId,
    fromAmount: first.fromAmount,
    receivingAssetId: last.receivingAssetId,
  };
}

interface LifiSwapStep {
  readonly sendingAssetId: string;
  readonly receivingAssetId: string;
  readonly fromAmount: bigint;
}
