// Spot Token Display Name（SIGLA-1019）——经包根测 (network, tokenIndex, l1Name) → 显示名。
import { describe, expect, it } from "vitest";

import { spotTokenDisplayName } from "../index";

describe("spotTokenDisplayName —— 镜像官方前端 L1 名 → 显示名映射", () => {
  it.each([
    [1204, "TZERO", "USDT"],
    [1129, "UNIT", "BTC"],
    [100, "PUMP", "PUMP-26"],
    [1397, "UUENA", "ENA"],
    [1474, "UENA", "ENA"],
  ])("testnet %i %s → %s", (index, l1Name, displayName) => {
    expect(spotTokenDisplayName("testnet", index, l1Name)).toBe(displayName);
  });

  it.each([
    [268, "USDT0", "USDT"],
    [197, "UBTC", "BTC"],
    [26, "PUMP", "PUMP-26"],
    [19, "ANSEM", "ANSEM-19"],
    [164, "MON", "MONPRO"],
    [383, "UMON", "MON"],
  ])("mainnet %i %s → %s", (index, l1Name, displayName) => {
    expect(spotTokenDisplayName("mainnet", index, l1Name)).toBe(displayName);
  });

  it("未命中原样返回 L1 名", () => {
    expect(spotTokenDisplayName("testnet", 0, "USDC")).toBe("USDC");
    expect(spotTokenDisplayName("mainnet", 150, "HYPE")).toBe("HYPE");
  });

  it("index 命中但 L1 名不符 → 原样返回（防 index 漂移误映射）", () => {
    expect(spotTokenDisplayName("testnet", 1204, "FOO")).toBe("FOO");
    expect(spotTokenDisplayName("mainnet", 268, "USDT")).toBe("USDT");
  });

  it("官方表把同一显示名组内的 L1 名抄互换（testnet 1474/1397 ENA）→ 链上真名仍命中", () => {
    // 2026-10-08 testnet spotMeta：1474 = UUENA、1397 = UENA，与官方 `Fh` 表的 l1Name 恰好互换
    expect(spotTokenDisplayName("testnet", 1474, "UUENA")).toBe("ENA");
    expect(spotTokenDisplayName("testnet", 1397, "UENA")).toBe("ENA");
  });

  it("组外 L1 名仍拒（testnet 100 链上是 AG，不显示 PUMP-26）", () => {
    expect(spotTokenDisplayName("testnet", 100, "AG")).toBe("AG");
    // 别组的 L1 名也不行：UNIT 属 BTC 组，不能借 1204 显示成 USDT
    expect(spotTokenDisplayName("testnet", 1204, "UNIT")).toBe("UNIT");
  });

  it("表按网络隔离：另一网的条目不生效", () => {
    // 1204 TZERO 只在 testnet 表；mainnet 同 index 同名也不改
    expect(spotTokenDisplayName("mainnet", 1204, "TZERO")).toBe("TZERO");
    // 268 USDT0 只在 mainnet 表
    expect(spotTokenDisplayName("testnet", 268, "USDT0")).toBe("USDT0");
  });
});
