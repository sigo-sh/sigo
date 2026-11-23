/**
 * 一笔待发的 EVM 交易是不是「把 master 自己的 USDC 充进它自己的 HyperCore 账户」——
 * 与 {@link executeDeposit} 发出的两种交易逐字段对拍（legacy `USDC.transfer(Bridge2)` /
 * CCTP `batchDepositForBurnWithAuth` 转发到 master）。
 *
 * 用途：web 内嵌钱包的签名确认策略只对这类**资金流向用户自己账户**的交易放行静默发送
 *（自动桥，ADR-0043 B1）；任何字段对不上一律 false ⇒ 弹钱包确认（fail closed）。
 * HL Bridge2 按发送方入账（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2>），
 * CCTP 转发的 HyperCore 收款方写在 hookData 里，二者都必须钉到 master。
 */
import { decodeFunctionData, erc20Abi, isAddressEqual, isHex, pad, type Hex } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { FundingRouteNetworkConfig } from "../../domain/FundingRoute";
import { CCTP_EXTENSION_ABI, encodeForwardHookData } from "./DepositExecutor";

/** HyperCore 转发目标 dex——与 `CctpFundingRoute.deposit.destinationDex` 同值域（当前只发 `0`）。 */
const FORWARD_DESTINATION_DEX = 0;

export interface PendingEvmTransaction {
  readonly to?: string;
  readonly data?: string;
  readonly value?: string | number | bigint;
}

type DepositAddressConfig = Pick<
  FundingRouteNetworkConfig,
  | "getLegacyUsdcAddress"
  | "getLegacyBridgeAddress"
  | "getCctpExtensionAddress"
  | "getCctpForwarderAddress"
  | "isCctpFundingEnabled"
>;

function hasNoValue(value: PendingEvmTransaction["value"]): boolean {
  return value === undefined || BigInt(value) === 0n;
}

function sameAddress(a: string, b: string): boolean {
  return isHex(a) && isHex(b) && isAddressEqual(a, b);
}

function isLegacyBridgeTransfer(network: DepositAddressConfig, data: Hex): boolean {
  const call = decodeFunctionData({ abi: erc20Abi, data });
  return (
    call.functionName === "transfer" && sameAddress(call.args[0], network.getLegacyBridgeAddress())
  );
}

function isCctpForwardToMaster(network: DepositAddressConfig, master: Address, data: Hex): boolean {
  const call = decodeFunctionData({ abi: CCTP_EXTENSION_ABI, data });
  const burn = call.args[1];
  const forwarder = pad(network.getCctpForwarderAddress()).toLowerCase();
  return (
    burn.mintRecipient.toLowerCase() === forwarder &&
    burn.destinationCaller.toLowerCase() === forwarder &&
    burn.hookData.toLowerCase() ===
      encodeForwardHookData(master, FORWARD_DESTINATION_DEX).toLowerCase()
  );
}

export function isOwnAccountDepositTransaction(
  network: DepositAddressConfig,
  master: Address,
  transaction: PendingEvmTransaction,
): boolean {
  const { to, data } = transaction;
  if (to === undefined || data === undefined || !isHex(data)) return false;
  if (!hasNoValue(transaction.value)) return false;
  try {
    if (sameAddress(to, network.getLegacyUsdcAddress())) {
      return isLegacyBridgeTransfer(network, data);
    }
    if (network.isCctpFundingEnabled() && sameAddress(to, network.getCctpExtensionAddress())) {
      return isCctpForwardToMaster(network, master, data);
    }
  } catch {
    // calldata 解不开（selector 不认识 / 编码坏）⇒ 不是我们发的充值交易。
    return false;
  }
  return false;
}
