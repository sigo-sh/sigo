import { describe, expect, it } from "vitest";

import { groupAddressDetected, groupAddressKindOf } from "./groupAddresses";

describe("链上地址识别（表驱动）", () => {
  it.each([
    ["EVM 地址", "pay 0x52908400098527886E0F7030069857D2E4169EE7 now", "evm"],
    ["EVM 地址（小写）", "0xde709f2102306220921060314715629080e2fb77", "evm"],
    ["BTC base58check", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT", "btc"],
    ["BTC P2SH", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", "btc"],
    ["BTC bech32", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "btc"],
    ["BTC bech32 大写", "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4", "btc"],
    ["Solana 公钥", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "solana"],
    ["Solana 全 1", "11111111111111111111111111111111", "solana"],
  ])("%s", (_label, text, kind) => {
    expect(groupAddressKindOf(text as string)).toBe(kind);
  });

  it.each([
    ["交易哈希（64 hex）不是 EVM 地址", "0x" + "a".repeat(64)],
    ["40 hex 粘在更长 hex 里不算", "0x" + "a".repeat(64) + "b"],
    ["BTC base58 校验和不对", "1BoatSLRHtKNngkdXEeobR76b53LETtpyU"],
    ["bech32 校验和不对", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5"],
    ["普通句子", "hello, no address here"],
    ["短 hex", "0x1234"],
  ])("%s", (_label, text) => {
    expect(groupAddressDetected(text)).toBe(false);
  });

  it("EVM 地址在 URL 路径里同样命中（正文规则先判）", () => {
    expect(
      groupAddressKindOf("https://etherscan.io/address/0x52908400098527886E0F7030069857D2E4169EE7"),
    ).toBe("evm");
  });
});
