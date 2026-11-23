import { describe, expect, it } from "vitest";

import { isValidUnitDepositAddress } from "./unitDepositAddress";
import { createUnitDepositAddressSession } from "./UnitDepositAddressSession";

// Unit testnet `/gen/<chain>/hyperliquid/<asset>/<master>` 实测返回（2026-10-11）。
const TESTNET = {
  bitcoin: "tb1pmzwd3hlc7qrjcedsxgrjfzeu7taevxrnz7cfqhn59ktea6cg656s88af78",
  solana: "Fqp7TzZDH5UwwbzD8gYrjAHAa2a8NmkDHKjvevMyyDXU",
  ethereum: "0x96E57B2D70d6f6Dc93C393f4E00e286385fb69eB",
  zcash: "tmG8bS9kPgg4deojPhJ7M7rDag722EdpJqD",
} as const;

describe("isValidUnitDepositAddress", () => {
  it.each(Object.entries(TESTNET))("%s：真实 Unit 返回通过", (chain, address) => {
    expect(isValidUnitDepositAddress(chain, address, "testnet")).toBe(true);
  });

  it("EVM 小写与全链系通用：小写 EVM 通过，checksum 错的大小写混排拒绝", () => {
    expect(isValidUnitDepositAddress("base", TESTNET.ethereum.toLowerCase(), "testnet")).toBe(true);
    const badChecksum = TESTNET.ethereum.replace("96E5", "96e5");
    expect(isValidUnitDepositAddress("ethereum", badChecksum, "testnet")).toBe(false);
  });

  it("BTC：校验和被破坏 / hrp 与网络不符 / 别的链的地址 ⇒ 非法", () => {
    const corrupted = `${TESTNET.bitcoin.slice(0, -1)}q`;
    expect(isValidUnitDepositAddress("bitcoin", corrupted, "testnet")).toBe(false);
    expect(isValidUnitDepositAddress("bitcoin", TESTNET.bitcoin, "mainnet")).toBe(false);
    expect(isValidUnitDepositAddress("bitcoin", TESTNET.ethereum, "testnet")).toBe(false);
  });

  it("Solana：长度不是 32B / 含非法字符 ⇒ 非法", () => {
    expect(isValidUnitDepositAddress("solana", "abc", "testnet")).toBe(false);
    expect(isValidUnitDepositAddress("solana", `${TESTNET.solana}0`, "testnet")).toBe(false);
  });

  it("Zcash：shielded / 版本字节与网络不符 ⇒ 非法", () => {
    expect(isValidUnitDepositAddress("zcash", "zs1abcdefghijklmnop", "testnet")).toBe(false);
    expect(isValidUnitDepositAddress("zcash", TESTNET.zcash, "mainnet")).toBe(false);
  });

  it("未知链系 fail closed", () => {
    expect(isValidUnitDepositAddress("dogecoin", "D8abc", "testnet")).toBe(false);
  });
});

describe("createUnitDepositAddressSession", () => {
  it("首次记录、同值 same、变化 drifted，且漂移粘滞", () => {
    const session = createUnitDepositAddressSession();
    expect(session.observe("k", "bitcoin", "A")).toBe("first");
    expect(session.observe("k", "bitcoin", "A")).toBe("same");
    expect(session.observe("k", "bitcoin", "B")).toBe("drifted");
    expect(session.observe("k", "bitcoin", "A")).toBe("drifted");
  });

  it("key 之间互不影响", () => {
    const session = createUnitDepositAddressSession();
    session.observe("k1", "bitcoin", "A");
    expect(session.observe("k2", "bitcoin", "B")).toBe("first");
  });

  it("EVM 只差大小写不算漂移，非 EVM 大小写逐字比较", () => {
    const session = createUnitDepositAddressSession();
    session.observe("e", "ethereum", "0xAbC");
    expect(session.observe("e", "ethereum", "0xabc")).toBe("same");
    session.observe("s", "solana", "AbC");
    expect(session.observe("s", "solana", "abc")).toBe("drifted");
  });

  it("clear 复位", () => {
    const session = createUnitDepositAddressSession();
    session.observe("k", "bitcoin", "A");
    session.observe("k", "bitcoin", "B");
    session.clear();
    expect(session.observe("k", "bitcoin", "B")).toBe("first");
  });
});
