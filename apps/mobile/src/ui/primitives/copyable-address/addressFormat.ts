// 地址展示与校验和（EIP-55）：纯函数，供 CopyableAddress 与测试使用。
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * 转 EIP-55 checksum 形态。非 0x + 40 位 hex 的输入原样返回——Herdbeat 的连接标识
 * 不一定是 EVM 地址，组件不该把别的字符串改写成地址。
 */
export function checksumAddress(address: string): string {
  if (!EVM_ADDRESS.test(address)) return address;
  const lower = address.slice(2).toLowerCase();
  const hash = bytesToHex(keccak_256(new TextEncoder().encode(lower)));
  let result = "0x";
  for (let index = 0; index < lower.length; index++) {
    const char = lower[index] ?? "";
    const nibble = Number.parseInt(hash[index] ?? "0", 16);
    result += nibble >= 8 ? char.toUpperCase() : char;
  }
  return result;
}

/** 头 6 位 + 尾 4 位露出的短地址（与完整行的重音首尾一致）。 */
export function shortAddress(address: string, head = 6, tail = 4): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}
