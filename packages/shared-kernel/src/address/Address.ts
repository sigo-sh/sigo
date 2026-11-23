/**
 * Address — EVM 地址协议级值对象（Shared Kernel）。从 trade-core 迁入（P2 B1b）。
 */
import { getAddress } from "viem";

export type Address = `0x${string}`;

export const ADDRESS_REGEX = /^0x[a-f0-9]{40}$/i;

export function isValidAddress(value: unknown): value is Address {
  return typeof value === "string" && ADDRESS_REGEX.test(value);
}

export function asAddress(value: string): Address {
  if (!ADDRESS_REGEX.test(value)) {
    throw new TypeError(`Invalid EVM address: ${value}`);
  }
  return value as Address;
}

export function normalizeAddress(value: Address): Address {
  return value.toLowerCase() as Address;
}

/**
 * 仅供展示的 EIP-55 checksum 大小写格式化（SIGLA-1375）。只读视觉口径，不改变地址本身的
 * 相等性/存储/签名语义——那些路径一律走 `normalizeAddress` 的小写归一，不受此函数影响。
 */
export function checksumAddress(value: Address): Address {
  return getAddress(value);
}
