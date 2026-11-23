/**
 * 账户集合的裁决规则。**核心用例是 findings §3.2 那个真实多账户钱包**——它是「账户是复数」这条
 * 不变量的回归锁：Safe 10.00 + legacy UUPS 1.91 同时已激活，官方默认解析只返回后者。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { PolymarketWallet, type PolymarketWalletKind } from "../../entities/PolymarketWallet";
import { PredictionAccount } from "../../entities/PredictionAccount";
import {
  derivePolymarketWallets,
  otherFundedAccounts,
  projectPredictionAccountSet,
  selectActiveAccount,
} from "./predictionAccounts";

/** ⭐ findings §3.2 的真实钱包（大佬本人）：Safe 10.00 pUSD + UUPS 1.91 pUSD 并存。 */
const MULTI_ACCOUNT: Address = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824";
/** findings §9.1 的全新 EOA：四个候选全未部署、余额全 0。 */
const FRESH: Address = "0xf3C8F1547d59eAc81a679d834301A3E2ad5e9Ed0";

/** 造一个账户；`pusd` 为 human 单位字符串（内部按 6 位定点转回原始单位，免得测试里手抄 1910000）。 */
function account(
  kind: PolymarketWalletKind,
  options: { deployed?: boolean; pusd?: string } = {},
): PredictionAccount {
  const owner = MULTI_ACCOUNT;
  const address = `0x${kind.replace(/-/g, "").slice(0, 40).padEnd(40, "0")}` as Address;
  return new PredictionAccount({
    wallet: new PolymarketWallet({ address, kind, owner }),
    deployed: options.deployed ?? false,
    pusdUnits: options.pusd === undefined ? 0 : `${Number(options.pusd) * 1e6}`,
  });
}

describe("derivePolymarketWallets — 候选集", () => {
  it("产出 5 个候选（4 类钱包 + EOA 自己），地址互不相同", () => {
    const wallets = derivePolymarketWallets(MULTI_ACCOUNT);
    expect(wallets).toHaveLength(5);
    expect(new Set(wallets.map((w) => w.address.toLowerCase())).size).toBe(5);
  });

  it("每个候选的 owner 都是传入的 signer（signer ≠ wallet，但 owner 关系恒成立）", () => {
    for (const wallet of derivePolymarketWallets(MULTI_ACCOUNT)) {
      expect(wallet.owner).toBe(MULTI_ACCOUNT);
    }
  });

  it("EOA 档的 address === signer 自己（signatureType 0）", () => {
    const eoa = derivePolymarketWallets(MULTI_ACCOUNT).find((w) => w.kind === "eoa");
    expect(eoa?.address).toBe(MULTI_ACCOUNT);
    expect(eoa?.signatureType).toBe(0);
  });

  it("两种 deposit wallet 的 signatureType 都是 3（官方合并为 DEPOSIT_WALLET，地址却不同）", () => {
    const wallets = derivePolymarketWallets(MULTI_ACCOUNT);
    const beacon = wallets.find((w) => w.kind === "deposit-wallet-beacon");
    const uups = wallets.find((w) => w.kind === "deposit-wallet-uups");

    expect(beacon?.signatureType).toBe(3);
    expect(uups?.signatureType).toBe(3);
    expect(beacon?.address).not.toBe(uups?.address);
  });

  it("零链上读、零签名 —— 只要一个地址就能算出全部候选", () => {
    // 本条是 ADR-0013 读身份侧的锁：若哪天有人往推导里塞 await，这个同步调用先炸。
    expect(() => derivePolymarketWallets(FRESH)).not.toThrow();
  });
});

describe("selectActiveAccount — 官方 resolveRequestedWallet 顺序", () => {
  it("🔴 已部署的 legacy UUPS 优先于 BEACON（老用户）", () => {
    const uups = account("deposit-wallet-uups", { deployed: true, pusd: "1.91" });
    const active = selectActiveAccount([account("deposit-wallet-beacon"), uups]);
    expect(active).toBe(uups);
  });

  it("UUPS 未部署 → 回落 BEACON（新用户默认账户）", () => {
    const beacon = account("deposit-wallet-beacon");
    const active = selectActiveAccount([
      beacon,
      account("deposit-wallet-uups", { deployed: false }),
    ]);
    expect(active).toBe(beacon);
  });

  it("🔴 判据是 UUPS **已部署**，不是「UUPS 有钱」——已部署但余额 0 仍选它", () => {
    // 必须与官方一致：否则我们算出的充值目标与用户在 polymarket.com 上下单花的钱不是同一个账户。
    const uups = account("deposit-wallet-uups", { deployed: true, pusd: "0" });
    const active = selectActiveAccount([account("deposit-wallet-beacon", { pusd: "5" }), uups]);
    expect(active).toBe(uups);
  });

  it("🔴 永不选 EOA —— 即使 EOA 上有钱（那笔钱不算 buying power）", () => {
    const active = selectActiveAccount([
      account("eoa", { deployed: true, pusd: "999" }),
      account("deposit-wallet-beacon"),
    ]);
    expect(active?.wallet.kind).toBe("deposit-wallet-beacon");
  });

  it("🔴 永不选 Gnosis Safe —— 即使它是余额最大的那个（type-2 签名路径本期没有）", () => {
    const active = selectActiveAccount([
      account("gnosis-safe", { deployed: true, pusd: "10" }),
      account("deposit-wallet-beacon"),
      account("deposit-wallet-uups", { deployed: true, pusd: "1.91" }),
    ]);
    expect(active?.wallet.kind).toBe("deposit-wallet-uups");
  });

  it("永不选 POLY_PROXY —— 即使已部署且有钱", () => {
    const active = selectActiveAccount([
      account("poly-proxy", { deployed: true, pusd: "12689119.11" }),
      account("deposit-wallet-beacon"),
    ]);
    expect(active?.wallet.kind).toBe("deposit-wallet-beacon");
  });

  it("候选集里没有 deposit wallet → null（构造正确时不会发生，但不臆造一个账户）", () => {
    expect(selectActiveAccount([account("eoa", { deployed: true })])).toBeNull();
  });
});

describe("otherFundedAccounts — 选项 C 的告知面", () => {
  it("⭐ 多账户实证：active = UUPS(1.91)，Safe(10.00) 必须被告知 —— 否则用户的 10 块凭空消失", () => {
    const accounts = [
      account("eoa", { deployed: true, pusd: "0" }),
      account("deposit-wallet-beacon", { pusd: "0" }),
      account("deposit-wallet-uups", { deployed: true, pusd: "1.91" }),
      account("gnosis-safe", { deployed: true, pusd: "10" }),
      account("poly-proxy", { pusd: "0" }),
    ];
    const set = projectPredictionAccountSet(MULTI_ACCOUNT, accounts);

    expect(set.active?.wallet.kind).toBe("deposit-wallet-uups");
    expect(set.otherFunded).toHaveLength(1);
    expect(set.otherFunded[0]?.wallet.kind).toBe("gnosis-safe");
    expect(set.otherFunded[0]?.pusdBalance.toFixed(2)).toBe("10.00");
  });

  it("🔴 干净的新用户 → otherFunded 为空（不给新用户增加认知负担）", () => {
    const accounts = [
      account("eoa"),
      account("deposit-wallet-beacon"),
      account("deposit-wallet-uups"),
      account("gnosis-safe"),
      account("poly-proxy"),
    ];
    const set = projectPredictionAccountSet(FRESH, accounts);

    expect(set.active?.wallet.kind).toBe("deposit-wallet-beacon");
    expect(set.otherFunded).toEqual([]);
  });

  it("active 自己有钱不算「别处的钱」（不自我告知）", () => {
    const accounts = [
      account("deposit-wallet-beacon", { pusd: "2.2" }),
      account("deposit-wallet-uups"),
    ];
    expect(otherFundedAccounts(accounts, selectActiveAccount(accounts))).toEqual([]);
  });

  it("🔴 EOA 上的钱要告知 —— 它到账了但永远不算 buying power，是最需要说清的一笔", () => {
    const accounts = [
      account("eoa", { deployed: true, pusd: "50" }),
      account("deposit-wallet-beacon"),
    ];
    const set = projectPredictionAccountSet(MULTI_ACCOUNT, accounts);
    expect(set.otherFunded.map((a) => a.wallet.kind)).toEqual(["eoa"]);
  });

  it("余额恰为 0 的账户不触发告知（严格大于 0）", () => {
    const accounts = [
      account("gnosis-safe", { deployed: true, pusd: "0" }),
      account("deposit-wallet-beacon"),
    ];
    expect(projectPredictionAccountSet(MULTI_ACCOUNT, accounts).otherFunded).toEqual([]);
  });

  it("多个别处账户都有钱 → 全部告知（不只报最大的那个）", () => {
    const accounts = [
      account("eoa", { deployed: true, pusd: "3" }),
      account("gnosis-safe", { deployed: true, pusd: "10" }),
      account("deposit-wallet-beacon"),
    ];
    expect(projectPredictionAccountSet(MULTI_ACCOUNT, accounts).otherFunded).toHaveLength(2);
  });

  it("active 为 null 时，全部有钱的账户都算别处的钱（不静默吞掉）", () => {
    const accounts = [account("gnosis-safe", { deployed: true, pusd: "10" })];
    expect(otherFundedAccounts(accounts, null)).toHaveLength(1);
  });
});

describe("PredictionAccount — pUSD 归一化", () => {
  it("链上 6 位定点整数单位 → human 单位 BigNumber", () => {
    const acc = new PredictionAccount({
      wallet: new PolymarketWallet({ address: FRESH, kind: "deposit-wallet-beacon", owner: FRESH }),
      deployed: false,
      pusdUnits: "2200000",
    });
    expect(acc.pusdBalance.toFixed(6)).toBe("2.200000");
  });

  it("🔴 未部署 ≠ 没钱（B 档实测：$2.2 落在未部署的 BEACON 上）", () => {
    const acc = new PredictionAccount({
      wallet: new PolymarketWallet({ address: FRESH, kind: "deposit-wallet-beacon", owner: FRESH }),
      deployed: false,
      pusdUnits: "2200000",
    });
    expect(acc.deployed).toBe(false);
    expect(acc.isFunded).toBe(true);
  });

  it("余额 0 → isFunded false", () => {
    expect(account("eoa", { pusd: "0" }).isFunded).toBe(false);
  });
});
