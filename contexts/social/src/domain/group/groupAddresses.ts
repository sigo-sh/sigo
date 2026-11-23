// 正文里的链上地址识别（ADR-0282 §2 R8，SIGLA-2303）：EVM / BTC / Solana 三种，只认强证据。
// 地址不走正文：分享仓位 / 订单 / 交易员由服务端渲染结构化卡片与 @提及。
// 纯函数住在 domain（两壳与群 DO 共用）；BTC 的 base58check 与 bech32 校验和都真算，形状像不算命中。
//
// 边界：`/tx/0x…64 hex` 是交易哈希不是 EVM 地址（40 hex 且前后不能粘着 hex）；BTC 校验和不过不命中；
// Solana 必须 base58 解码后恰好 32 字节。
import { sha256 } from "@noble/hashes/sha2";

export type GroupAddressKind = "evm" | "btc" | "solana";

const EVM_ADDRESS = /(?<![0-9a-z])0x[0-9a-f]{40}(?![0-9a-z])/i;
const BTC_BASE58 = /(?<![0-9A-Za-z])[13][1-9A-HJ-NP-Za-km-z]{24,34}(?![0-9A-Za-z])/g;
const BTC_BECH32 = /(?<![0-9A-Za-z])(?:bc|tb|bcrt)1[02-9ac-hj-np-z]{6,87}(?![0-9A-Za-z])/gi;
const BASE58_CANDIDATE = /(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![0-9A-Za-z])/g;

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** base58 → 字节；非法字符 = null。 */
function base58Decode(value: string): Uint8Array | null {
  let result = 0n;
  for (const char of value) {
    const index = BASE58_ALPHABET.indexOf(char);
    if (index === -1) return null;
    result = result * 58n + BigInt(index);
  }
  const bytes: number[] = [];
  while (result > 0n) {
    bytes.unshift(Number(result & 0xffn));
    result >>= 8n;
  }
  for (const char of value) {
    if (char !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** BTC base58check：解码恰 25 字节，前 21 字节的 sha256d 前 4 字节等于校验和。 */
function isBitcoinBase58Address(value: string): boolean {
  const bytes = base58Decode(value);
  if (bytes === null || bytes.length !== 25) return false;
  const payload = bytes.slice(0, 21);
  const checksum = bytes.slice(21);
  const digest = sha256(sha256(payload));
  return checksum.every((byte, index) => byte === digest[index]);
}

/** bech32 / bech32m 校验和（BIP-173 / BIP-350）。 */
function bech32Polymod(values: readonly number[]): number {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let index = 0; index < 5; index += 1)
      if (((top >>> index) & 1) === 1) chk ^= generators[index]!;
  }
  return chk >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const codes = [...hrp].map((char) => char.charCodeAt(0));
  return [...codes.map((code) => code >>> 5), 0, ...codes.map((code) => code & 31)];
}

function isValidBech32Address(value: string): boolean {
  const lower = value.toLowerCase();
  // 混合大小写不合法（BIP-173）。
  if (value !== lower && value !== value.toUpperCase()) return false;
  const separator = lower.lastIndexOf("1");
  if (separator < 1 || separator + 7 > lower.length) return false;
  const hrp = lower.slice(0, separator);
  if (hrp !== "bc" && hrp !== "tb" && hrp !== "bcrt") return false;
  const data = [...lower.slice(separator + 1)].map((char) => BECH32_CHARSET.indexOf(char));
  if (data.some((value) => value < 0)) return false;
  const checksum = bech32Polymod([...bech32HrpExpand(hrp), ...data]);
  // bech32 (BIP-173) 与 bech32m (BIP-350) 的残数各一个。
  return checksum === 1 || checksum === 0x2bc830a3;
}

/** 正文命中的地址种类（先 EVM，再 BTC，再 Solana）；没有 = null。 */
export function groupAddressKindOf(text: string): GroupAddressKind | null {
  if (EVM_ADDRESS.test(text)) return "evm";
  for (const match of text.matchAll(BTC_BASE58)) if (isBitcoinBase58Address(match[0])) return "btc";
  for (const match of text.matchAll(BTC_BECH32)) if (isValidBech32Address(match[0])) return "btc";
  for (const match of text.matchAll(BASE58_CANDIDATE)) {
    const bytes = base58Decode(match[0]);
    // 32 字节 = Solana 公钥；BTC base58check 解出来是 25 字节，不会撞。
    if (bytes !== null && bytes.length === 32) return "solana";
  }
  return null;
}

export function groupAddressDetected(text: string): boolean {
  return groupAddressKindOf(text) !== null;
}
