import { describe, expect, it } from "vitest";

import { scanDmSecret } from "./dmSecretScan";

// 全部是公开测试向量：BIP39 官方 abandon … about、Hardhat #0 私钥。绝不使用真实密钥。
const PUBLIC_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PUBLIC_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

describe("scanDmSecret", () => {
  it("BIP39 校验和通过的 12 词 → block", () => {
    expect(scanDmSecret(`my phrase is ${PUBLIC_MNEMONIC}`)).toEqual({
      kind: "mnemonic",
      severity: "block",
    });
  });

  it("BIP39 校验和通过的 24 词 → block", () => {
    expect(scanDmSecret(`${"abandon ".repeat(23)}art`)).toEqual({
      kind: "mnemonic",
      severity: "block",
    });
  });

  it("0x + 64 hex → block", () => {
    expect(scanDmSecret(`key: ${PUBLIC_PRIVATE_KEY}`)).toEqual({
      kind: "private_key",
      severity: "block",
    });
  });

  it("校验和不过的 12 / 24 词只提示", () => {
    const invalid = Array.from({ length: 12 }, () => "abandon").join(" ");
    expect(scanDmSecret(invalid)).toEqual({ kind: "mnemonic", severity: "hint" });
    expect(scanDmSecret(Array.from({ length: 24 }, () => "abandon").join(" "))).toEqual({
      kind: "mnemonic",
      severity: "hint",
    });
  });

  it("像私钥但长度不对只提示", () => {
    expect(scanDmSecret("0x" + "a".repeat(63))).toEqual({
      kind: "private_key",
      severity: "hint",
    });
    expect(scanDmSecret("a".repeat(64))).toEqual({ kind: "private_key", severity: "hint" });
  });

  it("正常消息 / 公链地址 / 普通句子不命中", () => {
    expect(scanDmSecret("gm, see you at 9")).toBeNull();
    // 0x + 40 hex 是公开地址，不是私钥。
    expect(scanDmSecret("0xac0974bec39a17e36ba4a6b4d238ff944bacb478")).toBeNull();
    // 交易哈希也长 0x + 64 hex：按 ADR-0252 §7 属强证据，接受这条误判（安全优先）。
    expect(scanDmSecret("0x" + "ab".repeat(32))).toEqual({
      kind: "private_key",
      severity: "block",
    });
  });

  it("BIP39 词但不足 12 词不命中", () => {
    expect(scanDmSecret("abandon abandon abandon about")).toBeNull();
  });
});
