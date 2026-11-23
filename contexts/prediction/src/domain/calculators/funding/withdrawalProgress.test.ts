/**
 * 提现相位派生——**记录本身就是状态机**（不另立 phase 字段，两份真相必漂）。
 *
 * 盯的两条最贵的分支：
 * - 回执到了 ≠ 完成（钱离开了账户，但还没到目的地）；
 * - 桥报失败 ≠ 签名前失败——前者钱已经出去了，UI 必须分开说。
 */
import { describe, expect, it } from "vitest";

import type { DepositLeg } from "./depositProgress";
import { deriveWithdrawalPhase } from "./withdrawalProgress";

const leg = (status: DepositLeg["status"]): DepositLeg => ({
  status,
  createdTimeMs: 1_700_000_000_000,
  txHash: "0xleg",
});

const SIGNING = { txHash: null, confirmedAtMs: null };
const SUBMITTED = { txHash: "0xtx", confirmedAtMs: null };
const CONFIRMED = { txHash: "0xtx", confirmedAtMs: 1_700_000_000_000 };

describe("deriveWithdrawalPhase", () => {
  it("无记录 → idle", () => {
    expect(deriveWithdrawalPhase({ record: undefined, error: null, legs: undefined })).toBe("idle");
  });

  it("四阶段按记录推进：签名中 → 上链中 → 跨链中 → 已完成", () => {
    expect(deriveWithdrawalPhase({ record: SIGNING, error: null, legs: undefined })).toBe(
      "signing",
    );
    expect(deriveWithdrawalPhase({ record: SUBMITTED, error: null, legs: undefined })).toBe(
      "submitting",
    );
    // 🔴 回执到了**不是完成**——钱离开了账户，但还没到用户填的目的地。
    expect(deriveWithdrawalPhase({ record: CONFIRMED, error: null, legs: undefined })).toBe(
      "bridging",
    );
    expect(deriveWithdrawalPhase({ record: CONFIRMED, error: null, legs: [] })).toBe("bridging");
    expect(
      deriveWithdrawalPhase({ record: CONFIRMED, error: null, legs: [leg("PROCESSING")] }),
    ).toBe("bridging");
    // 🔴 完成判据 = 桥的 /status（**提现侧它可信**：终点就是用户填的目的地）。
    expect(
      deriveWithdrawalPhase({ record: CONFIRMED, error: null, legs: [leg("COMPLETED")] }),
    ).toBe("completed");
  });

  it("多条腿：只要还有非终态的就仍是跨链中", () => {
    expect(
      deriveWithdrawalPhase({
        record: CONFIRMED,
        error: null,
        legs: [leg("COMPLETED"), leg("SUBMITTED")],
      }),
    ).toBe("bridging");
  });

  it("🔴 桥报 FAILED → failed（钱已经出去了，与「签名前失败」不是一回事）", () => {
    expect(deriveWithdrawalPhase({ record: CONFIRMED, error: null, legs: [leg("FAILED")] })).toBe(
      "failed",
    );
  });

  it("提交动作抛错 → failed，压过一切（那一刻钱还没动）", () => {
    expect(
      deriveWithdrawalPhase({ record: SIGNING, error: new Error("rejected"), legs: undefined }),
    ).toBe("failed");
    expect(
      deriveWithdrawalPhase({ record: undefined, error: new Error("boom"), legs: undefined }),
    ).toBe("failed");
  });
});
