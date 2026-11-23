/**
 * 充值进度派生。**最重要的一条是「`/status` COMPLETED ≠ 到账」**——纯函数在此把那条实测结论
 * 钉死（findings §9.5）。若哪天有人「简化」成「COMPLETED 就是完成」，这里先炸。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  deriveDepositProgress,
  recentLegs,
  type DepositLeg,
  type DepositLegStatus,
} from "./depositProgress";

const leg = (
  status: DepositLegStatus,
  createdTimeMs = 1_000,
  txHash: string | null = "0xabc",
): DepositLeg => ({
  status,
  createdTimeMs,
  txHash,
});

const bn = (n: string) => new BigNumber(n);

describe("deriveDepositProgress — 🔴 /status 的 COMPLETED ≠ pUSD 到账", () => {
  it("🔴 桥的腿全 COMPLETED、但余额没涨 → `bridged`，**不是 credited**", () => {
    // 这正是 B 档实测的形状：两条腿都 COMPLETED，而它们的终点是 **USDC.e 不是 pUSD**
    // ⇒ 包装成 pUSD 那一步不在 /status 里。把这判成完成 = 在包装步失败时误报成功。
    const progress = deriveDepositProgress({
      legs: [leg("COMPLETED", 1_000), leg("COMPLETED", 2_000)],
      pusdBalance: bn("1.91"),
      baselinePusd: bn("1.91"),
    });
    expect(progress.phase).toBe("bridged");
  });

  it("🔴 余额涨了 → `credited`（唯一的完成判据）", () => {
    const progress = deriveDepositProgress({
      legs: [leg("COMPLETED", 1_000), leg("COMPLETED", 2_000)],
      pusdBalance: bn("4.11"),
      baselinePusd: bn("1.91"),
    });
    expect(progress.phase).toBe("credited");
  });

  it("🔴 余额涨了压倒一切 —— 即使 /status 还在 PROCESSING（余额才是权威）", () => {
    const progress = deriveDepositProgress({
      legs: [leg("PROCESSING")],
      pusdBalance: bn("4.11"),
      baselinePusd: bn("1.91"),
    });
    expect(progress.phase).toBe("credited");
  });

  it("🔴 余额涨了压倒 FAILED —— 多腿下一条失败一条成功时，钱能用了只有余额说了算", () => {
    const progress = deriveDepositProgress({
      legs: [leg("FAILED", 1_000), leg("COMPLETED", 2_000)],
      pusdBalance: bn("4.11"),
      baselinePusd: bn("1.91"),
    });
    expect(progress.phase).toBe("credited");
  });

  it("余额恰好等于基线 → 不算到账（严格大于；基线已含充值前余额）", () => {
    expect(
      deriveDepositProgress({
        legs: [leg("COMPLETED")],
        pusdBalance: bn("1.91"),
        baselinePusd: bn("1.91"),
      }).phase,
    ).toBe("bridged");
  });
});

describe("deriveDepositProgress — 过程态与失败", () => {
  it.each(["DEPOSIT_DETECTED", "PROCESSING", "ORIGIN_TX_CONFIRMED", "SUBMITTED"] as const)(
    "非终态腿 %s → bridging",
    (status) => {
      expect(
        deriveDepositProgress({ legs: [leg(status)], pusdBalance: bn("0"), baselinePusd: bn("0") })
          .phase,
      ).toBe("bridging");
    },
  );

  it("FAILED 且余额没涨 → failed（明确告知，不让用户无限等待）", () => {
    expect(
      deriveDepositProgress({ legs: [leg("FAILED")], pusdBalance: bn("0"), baselinePusd: bn("0") })
        .phase,
    ).toBe("failed");
  });

  it("一条在途 + 一条已完成 → 仍是 bridging（没走完就是没走完）", () => {
    expect(
      deriveDepositProgress({
        legs: [leg("COMPLETED", 1_000), leg("PROCESSING", 2_000)],
        pusdBalance: bn("0"),
        baselinePusd: bn("0"),
      }).phase,
    ).toBe("bridging");
  });

  it("无腿 → idle（什么都不显示）", () => {
    expect(
      deriveDepositProgress({ legs: [], pusdBalance: bn("1.91"), baselinePusd: bn("1.91") }).phase,
    ).toBe("idle");
  });
});

describe("deriveDepositProgress — 未武装 / 未读到", () => {
  it("基线未武装 → 不判定到账（不拿一个没有基线的余额当涨了）", () => {
    expect(
      deriveDepositProgress({
        legs: [leg("COMPLETED")],
        pusdBalance: bn("999"),
        baselinePusd: undefined,
      }).phase,
    ).toBe("bridged");
  });

  it("余额还没读到 → 不判定到账", () => {
    expect(
      deriveDepositProgress({
        legs: [leg("COMPLETED")],
        pusdBalance: undefined,
        baselinePusd: bn("0"),
      }).phase,
    ).toBe("bridged");
  });
});

describe("deriveDepositProgress — latestLeg", () => {
  it("取 createdTimeMs 最大的那条（响应顺序不保证——实测两次返回顺序就不同）", () => {
    const progress = deriveDepositProgress({
      legs: [leg("COMPLETED", 2_000, "0xnew"), leg("COMPLETED", 1_000, "0xold")],
      pusdBalance: bn("0"),
      baselinePusd: bn("0"),
    });
    expect(progress.latestLeg?.txHash).toBe("0xnew");
  });

  it("无腿 → null", () => {
    expect(
      deriveDepositProgress({ legs: [], pusdBalance: undefined, baselinePusd: undefined })
        .latestLeg,
    ).toBeNull();
  });
});

describe("recentLegs — 🔴 /status 返回全部历史，必须按时刻过滤", () => {
  it("滤掉早于基线时刻的旧腿（否则有历史的地址会被永久判成「刚充过值」）", () => {
    // 实测：B 档几天前那笔至今仍在 /status 响应里。
    const legs = [leg("COMPLETED", 1_000), leg("PROCESSING", 5_000)];
    expect(recentLegs(legs, 3_000)).toHaveLength(1);
    expect(recentLegs(legs, 3_000)[0]?.status).toBe("PROCESSING");
  });

  it("恰好等于基线时刻的腿算「本次」（边界含）", () => {
    expect(recentLegs([leg("COMPLETED", 3_000)], 3_000)).toHaveLength(1);
  });

  it("全是旧腿 → 空（⇒ idle，页面干净）", () => {
    expect(recentLegs([leg("COMPLETED", 1_000)], 3_000)).toEqual([]);
  });
});
