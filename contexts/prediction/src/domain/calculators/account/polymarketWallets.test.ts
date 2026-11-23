/**
 * 钱包推导的**黄金向量**——全部链上验证过（`owner()` / `getOwners()` 精确匹配、控制组不部署），
 * 见 findings §3.1 / §3.2 / §9.1。
 *
 * 🔴 **这些是「钉真值」不是脑补期望值**：期望列取自链上实际存在的合约，不是照着实现算一遍再抄回来。
 * 若哪天实现改了而这些值没跟着改，**不是测试过时了，是我们开始把用户的钱算到错误的地址上**。
 * 别「修」它们——去修实现，或先确认 Polymarket 真的换了常量（探针会先报）。
 *
 * findings 记录的地址是全小写；实现返回 EIP-55 校验和大小写 ⇒ 比较不区分大小写（`isSameAddress`
 * 本就是这个语义），另有一条单测钉死「输出是校验和大小写」这一显示层事实。
 */
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  deriveBeaconDepositWallet,
  deriveProxyWallet,
  deriveSafeWallet,
  deriveUupsDepositWallet,
  isSameAddress,
  POLYMARKET_WALLET_CONFIG,
} from "./polymarketWallets";

/** whale = 仓库 `.env.example` 里那个调试地址；它自己是个 type-1 proxy，此处只当 signer 用。 */
const WHALE: Address = "0x204f72f35326db932158cba6adff0b9a1da95e14";
/** ⭐ 多账户实证钱包：Safe 10.00 pUSD + legacy UUPS 1.91 pUSD **同时已激活**（findings §3.2）。 */
const MULTI_ACCOUNT: Address = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824";
/** B 档 $2.2 真钱冒烟的全新 EOA（findings §9.1）——干净新用户形态。 */
const FRESH: Address = "0xf3C8F1547d59eAc81a679d834301A3E2ad5e9Ed0";

describe("deriveUupsDepositWallet — legacy UUPS（黄金向量，链上 owner() 已验）", () => {
  it("whale 0x204f72f3… → 0xa362137c…（已部署 125B，owner() 匹配）", () => {
    expect(
      isSameAddress(deriveUupsDepositWallet(WHALE), "0xa362137cd891d0c259d7010f4c03dfbe62a811df"),
    ).toBe(true);
  });

  it("多账户钱包 0x7FEA6971… → 0x73a36eec…（已部署，持 1.91 pUSD）", () => {
    expect(
      isSameAddress(
        deriveUupsDepositWallet(MULTI_ACCOUNT),
        "0x73a36eec9fa2438867f341b312c0a06c98b6bffc",
      ),
    ).toBe(true);
  });
});

describe("deriveBeaconDepositWallet — BEACON（新用户默认账户）", () => {
  it("多账户钱包 0x7FEA6971… → 0x4e97edbb…（未部署 ⇒ 官方规则轮不上它）", () => {
    expect(
      isSameAddress(
        deriveBeaconDepositWallet(MULTI_ACCOUNT),
        "0x4e97edbb9830387a3fc085b12a07e89a33ab6b20",
      ),
    ).toBe(true);
  });

  it("🔴 全新 EOA 0xf3C8F154… → 0x7f25d6b5…（B 档 $2.2 真钱实际到账于此）", () => {
    // 这一条是整套推导**唯一被真钱验证过终点**的向量：2.2 USDC 从 Arbitrum 打进 bridge，
    // pUSD 落在这个地址上（findings §9.3）。它同时证明「未部署的地址照样持有 pUSD」。
    expect(
      isSameAddress(deriveBeaconDepositWallet(FRESH), "0x7f25d6b5842b495d2955e62e088bcfb560b36d04"),
    ).toBe(true);
  });
});

describe("deriveSafeWallet — Gnosis Safe（type 2）", () => {
  it("多账户钱包 0x7FEA6971… → 0x175bbfd5…（已部署，持 10.00 pUSD，getOwners() 匹配）", () => {
    expect(
      isSameAddress(deriveSafeWallet(MULTI_ACCOUNT), "0x175bbfd5a835a18ea92f3a34d6f86dea1184c0c2"),
    ).toBe(true);
  });
});

describe("⭐ 账户是复数 —— 这条不变量的回归锁", () => {
  it("同一个 EOA 推出 4 个互不相同的地址（findings §3.2：其中 2 个同时有钱）", () => {
    // 若哪天有人把模型退化回「一个 EOA = 一个账户」，这条先炸。
    const addresses = [
      MULTI_ACCOUNT,
      deriveBeaconDepositWallet(MULTI_ACCOUNT),
      deriveUupsDepositWallet(MULTI_ACCOUNT),
      deriveSafeWallet(MULTI_ACCOUNT),
      deriveProxyWallet(MULTI_ACCOUNT),
    ].map((a) => a.toLowerCase());

    expect(new Set(addresses).size).toBe(5);
  });

  it("Safe 与 UUPS 是两个不同地址（各自有钱，官方默认解析只返回后者）", () => {
    expect(
      isSameAddress(deriveSafeWallet(MULTI_ACCOUNT), deriveUupsDepositWallet(MULTI_ACCOUNT)),
    ).toBe(false);
  });
});

describe("推导是纯函数", () => {
  it("同一 signer 恒得同一地址（可脱网复算，无隐藏状态）", () => {
    expect(deriveBeaconDepositWallet(WHALE)).toBe(deriveBeaconDepositWallet(WHALE));
  });

  it("signer 大小写不影响结果（EIP-55 校验和只是显示层）", () => {
    expect(
      isSameAddress(
        deriveBeaconDepositWallet(MULTI_ACCOUNT.toLowerCase() as Address),
        deriveBeaconDepositWallet(getAddress(MULTI_ACCOUNT)),
      ),
    ).toBe(true);
  });

  it("不同 signer 得不同地址（salt 真的绑定 owner）", () => {
    expect(isSameAddress(deriveBeaconDepositWallet(WHALE), deriveBeaconDepositWallet(FRESH))).toBe(
      false,
    );
  });

  it("输出是 EIP-55 校验和大小写（可直接展示 / 传给钱包）", () => {
    const beacon = deriveBeaconDepositWallet(FRESH);
    expect(beacon).toBe(getAddress(beacon));
  });
});

describe("deriveProxyWallet — POLY_PROXY（type 1）", () => {
  it("推出的是确定性地址且 ≠ signer 自身", () => {
    expect(isSameAddress(deriveProxyWallet(WHALE), WHALE)).toBe(false);
  });
});

describe("isSameAddress", () => {
  it("大小写不敏感（EVM 地址等价语义）", () => {
    expect(
      isSameAddress(
        "0xABC0000000000000000000000000000000000001",
        "0xabc0000000000000000000000000000000000001",
      ),
    ).toBe(true);
  });

  it("不同地址 → false", () => {
    expect(
      isSameAddress(
        "0xabc0000000000000000000000000000000000001",
        "0xabc0000000000000000000000000000000000002",
      ),
    ).toBe(false);
  });
});

describe("POLYMARKET_WALLET_CONFIG — 常量护栏", () => {
  it("🔴 常量是从 SDK sourcemap 挖的、无稳定性承诺 ⇒ 改动须过探针（本条只钉当前实测值）", () => {
    // 改这里 = 改「用户的钱去哪」。若探针报了漂移，先读 08 票再动，别顺手改绿。
    expect(POLYMARKET_WALLET_CONFIG).toEqual({
      depositWalletFactory: "0x00000000000Fb5C9ADea0298D729A0CB3823Cc07",
      depositWalletBeacon: "0x7A18EDfe055488A3128f01F563e5B479D92ffc3a",
      depositWalletImplementation: "0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB",
      proxyFactory: "0xaB45c5A4B0c941a2F231C04C3f49182e1A254052",
      proxyImplementation: "0x44e999d5c2F66Ef0861317f9A4805AC2e90aEB4f",
      safeFactory: "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b",
      safeInitCodeHash: "0x2bce2127ff07fb632d16c8347c4ebf501f4841168bed00d9e6ef715ddb6fcecf",
    });
  });
});
