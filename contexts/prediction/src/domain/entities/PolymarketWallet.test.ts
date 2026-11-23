/**
 * PolymarketWallet 的判别式。这些 getter 看着像样板，但 `isEoa` 是**充值收款目标的防呆闸**
 * （EOA 上的 pUSD 不算 buying power ⇒ 打过去 = 静默丢钱），值得单测。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { PolymarketWallet, type PolymarketWalletKind } from "./PolymarketWallet";

const OWNER: Address = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824";
const OTHER: Address = "0x175BBfd5a835A18eA92f3A34d6F86dea1184c0C2";

const wallet = (kind: PolymarketWalletKind, address: Address = OTHER) =>
  new PolymarketWallet({ address, kind, owner: OWNER });

describe("signatureType — 官方 SignatureType 枚举", () => {
  it.each([
    ["eoa", 0],
    ["poly-proxy", 1],
    ["gnosis-safe", 2],
    ["deposit-wallet-uups", 3],
    ["deposit-wallet-beacon", 3],
  ] as const)("%s → %i", (kind, expected) => {
    expect(wallet(kind).signatureType).toBe(expected);
  });
});

describe("isDepositWallet — 本期唯一支持下单的那一族（type 3 / POLY_1271）", () => {
  it.each(["deposit-wallet-uups", "deposit-wallet-beacon"] as const)("%s → true", (kind) => {
    expect(wallet(kind).isDepositWallet).toBe(true);
  });

  it.each(["eoa", "poly-proxy", "gnosis-safe"] as const)("%s → false", (kind) => {
    expect(wallet(kind).isDepositWallet).toBe(false);
  });
});

describe("isEoa — 🔴 充值收款目标的防呆闸", () => {
  it("EOA → true（官方：EOA 持有的 pUSD 不算 buying power ⇒ 绝不能当收款目标）", () => {
    expect(wallet("eoa", OWNER).isEoa).toBe(true);
  });

  it.each(["poly-proxy", "gnosis-safe", "deposit-wallet-uups", "deposit-wallet-beacon"] as const)(
    "%s → false",
    (kind) => {
      expect(wallet(kind).isEoa).toBe(false);
    },
  );
});

describe("equals — 地址等价（大小写不敏感）", () => {
  it("同地址不同大小写 → 相等", () => {
    expect(
      wallet("gnosis-safe", OTHER).equals(wallet("gnosis-safe", OTHER.toLowerCase() as Address)),
    ).toBe(true);
  });

  it("不同地址 → 不等", () => {
    expect(wallet("gnosis-safe", OTHER).equals(wallet("eoa", OWNER))).toBe(false);
  });

  it("identity 是地址、不是 kind —— 同一地址即同一钱包", () => {
    expect(wallet("gnosis-safe", OTHER).equals(wallet("poly-proxy", OTHER))).toBe(true);
  });
});
