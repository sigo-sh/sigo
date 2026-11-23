/**
 * hyperCoreSystemAddress —— HyperCore ↔ HyperEVM 的 system address 判别（纯函数）。
 *
 * 判别式：首字节 `0x20` 且其余 19 bytes 编码出的 token index 落在安全整数内
 * （真实 system address 形如 `0x2000…<index>`，高位全零）。随机用户地址即使以 `0x20` 开头，
 * 其余 19 bytes 也会解出天文数字，因此不会被误判。HYPE 的 `0x2222…2222` 是固定例外。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers#system-addresses
 *
 * 消费方：Core Token Send 目的地守卫、提现目的地址校验（ADR-0160）。
 */
import { HYPE_SYSTEM_ADDRESS } from "./CoreEvmTransferAsset";

const DERIVED_SYSTEM_ADDRESS_RE = /^0x20([0-9a-fA-F]{38})$/;

export function isHyperCoreSystemAddress(address: string): boolean {
  if (address.toLowerCase() === HYPE_SYSTEM_ADDRESS) return true;
  const match = DERIVED_SYSTEM_ADDRESS_RE.exec(address);
  if (match === null) return false;
  return BigInt(`0x${match[1]}`) <= BigInt(Number.MAX_SAFE_INTEGER);
}
