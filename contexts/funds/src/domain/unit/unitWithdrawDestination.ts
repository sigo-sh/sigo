/**
 * unitWithdrawDestination — Unit 提现目的地地址格式校验（SIGLA-876 AC1）。
 *
 * 用户在提现表单里填的是**外链地址**（Unit `/gen/hyperliquid/:chain/:asset/:外链地址` 的
 * 最后一段），不是 HL 地址——四条链系各自的编码规则完全不同，格式错一次就是不可逆丢币
 * （Unit Bridge domain language「目的地址格式不校验就签 spotSend」是明文 Avoid 项）。
 *
 * 校验深度按链系分工：
 * - EVM（ethereum/avalanche/monad/plasma/base）：`viem` `isAddress`——**校验 checksum**
 *   （大小写混排必须与 EIP-55 校验和一致，全小写/全大写按规范放行）。
 * - Bitcoin：完整 BIP-173/350 bech32 校验和（segwit v0 用 bech32、v1+/Taproot 用 bech32m，
 *   两种常量都接受），前缀按当前网络锁定 mainnet=`bc` / testnet=`tb`。
 * - Solana：base58 解码后必须恰好 32 字节（ed25519 公钥长度）——Solana 地址本身无校验和。
 * - Zcash（仅 transparent t-addr）：base58 解码后必须恰好 26 字节（2 字节版本前缀 + 20 字节
 *   哈希 + 4 字节校验和）且前缀匹配已知版本字节；**不验证 base58check 校验和本身**（需要
 *   SHA-256，会让本函数变成异步，与其余三条链系及本 context 其它目的地校验器的同步契约不一致）——
 *   本函数只挡明显的格式/链系错配；地址能否被 Unit 接受由下游 `/gen` 反查判定（不验签，ADR-0146）。
 *
 * https://en.bitcoin.it/wiki/BIP_0173 · https://en.bitcoin.it/wiki/BIP_0350
 */
import { isAddress } from "viem";

import type { Network } from "@sigla/shared-kernel";

export type UnitWithdrawDestinationIssue = "empty" | "invalid-format";

export type UnitWithdrawChainFamily = "bitcoin" | "solana" | "evm" | "zcash";

const EVM_CHAIN_IDS = new Set(["ethereum", "avalanche", "monad", "plasma", "base"]);

/** 按 manifest `chain.id`（Unit `srcChain`/`dstChain` 真值）分派到地址格式族。 */
export function unitWithdrawChainFamily(chainId: string): UnitWithdrawChainFamily | null {
  if (chainId === "bitcoin") return "bitcoin";
  if (chainId === "solana") return "solana";
  if (chainId === "zcash") return "zcash";
  if (EVM_CHAIN_IDS.has(chainId)) return "evm";
  return null;
}

/**
 * 目的地址的额外约束须知（壳按 i18n 渲染）。Zcash 只收 transparent（t-addr）——shielded 地址会被
 * 本地校验拦下，这句提示告诉用户为什么、以及钱包需要支持 transparent 交易（HL 官方提现弹窗同句）。
 */
export type UnitWithdrawDestinationNotice = "zcash-transparent-only";

export function unitWithdrawDestinationNotice(
  chainId: string,
): UnitWithdrawDestinationNotice | null {
  return unitWithdrawChainFamily(chainId) === "zcash" ? "zcash-transparent-only" : null;
}

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
/** bech32（BIP-173，segwit v0）与 bech32m（BIP-350，segwit v1+/Taproot）的校验和常量。 */
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function bech32Polymod(values: readonly number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) {
      if (((top >>> i) & 1) !== 0) checksum ^= BECH32_GENERATOR[i]!;
    }
  }
  return checksum >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const chars = [...hrp];
  return [
    ...chars.map((char) => char.charCodeAt(0) >> 5),
    0,
    ...chars.map((char) => char.charCodeAt(0) & 31),
  ];
}

/** BTC bech32/bech32m 地址；hrp 按网络锁定（mainnet `bc` / testnet `tb`）。 */
function isValidBitcoinAddress(address: string, hrp: "bc" | "tb"): boolean {
  // BIP-173：整串必须全小写或全大写，禁止混排；校验和统一按小写算。
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return false;
  const value = address.toLowerCase();
  if (value.length < 8 || value.length > 90) return false;
  const separator = value.lastIndexOf("1");
  if (separator < 1 || value.length - separator - 1 < 6) return false;
  if (value.slice(0, separator) !== hrp) return false;

  const data: number[] = [];
  for (const char of value.slice(separator + 1)) {
    const index = BECH32_CHARSET.indexOf(char);
    if (index === -1) return false;
    data.push(index);
  }
  const checksum = bech32Polymod([...bech32HrpExpand(hrp), ...data]);
  return checksum === BECH32_CONST || checksum === BECH32M_CONST;
}

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** 通用 base58 解码（Bitcoin/Solana 共用字母表）；非法字符或空串返回 null。 */
function base58Decode(value: string): Uint8Array | null {
  if (value.length === 0) return null;
  let leadingZeros = 0;
  for (const char of value) {
    if (char !== "1") break;
    leadingZeros++;
  }
  let num = 0n;
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit === -1) return null;
    num = num * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (num > 0n) {
    bytes.unshift(Number(num % 256n));
    num /= 256n;
  }
  return new Uint8Array([...new Array<number>(leadingZeros).fill(0), ...bytes]);
}

/** Solana 地址 = 32 字节 ed25519 公钥的 base58 编码，无校验和。 */
function isValidSolanaAddress(address: string): boolean {
  return base58Decode(address)?.length === 32;
}

/** Zcash transparent（t-addr）版本字节，来自 zcashd `chainparams.cpp` 的 base58Prefixes。 */
const ZEC_TRANSPARENT_VERSION_BYTES: Record<Network, readonly [number, number][]> = {
  mainnet: [
    [0x1c, 0xb8], // t1 (P2PKH)
    [0x1c, 0xbd], // t3 (P2SH)
  ],
  testnet: [
    [0x1d, 0x25], // tm (P2PKH)
    [0x1c, 0xba], // t2 (P2SH)
  ],
};

/** base58check 结构长度 + 版本字节匹配；不验证校验和本身，见文件头。 */
function isValidZecTransparentAddress(address: string, network: Network): boolean {
  const decoded = base58Decode(address);
  if (decoded === null || decoded.length !== 26) return false;
  return ZEC_TRANSPARENT_VERSION_BYTES[network].some(
    ([first, second]) => decoded[0] === first && decoded[1] === second,
  );
}

/**
 * 目的地地址格式校验；`chainId` 取 capability 的 `chain.id`（未知链系一律 fail closed）。
 * 只挡格式/链系错配——地址是否被 Unit 接受由下游 `/gen` 反查判定（ADR-0146）。
 */
export function validateUnitWithdrawDestination(
  chainId: string,
  address: string,
  network: Network,
): UnitWithdrawDestinationIssue | null {
  const trimmed = address.trim();
  if (trimmed.length === 0) return "empty";

  const family = unitWithdrawChainFamily(chainId);
  const isValid =
    family === "bitcoin"
      ? isValidBitcoinAddress(trimmed, network === "mainnet" ? "bc" : "tb")
      : family === "solana"
        ? isValidSolanaAddress(trimmed)
        : family === "zcash"
          ? isValidZecTransparentAddress(trimmed, network)
          : family === "evm"
            ? isAddress(trimmed)
            : false;

  return isValid ? null : "invalid-format";
}
