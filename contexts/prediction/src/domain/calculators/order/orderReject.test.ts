import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { classifyPredictionReject } from "./orderReject";

const bn = (v: string): BigNumber => new BigNumber(v);

/**
 * 实测原文（2026-07 mainnet，clob.polymarket.com POST /order 400）——**逐字**留档。
 * 分类器唯一的输入契约就是这串字符串的形状，改动它等于改协议假设。
 */
const REAL_REJECT =
  "not enough balance / allowance: the balance is not enough -> balance: 7439620, order amount: 10250000";

describe("classifyPredictionReject", () => {
  it("余额确实不够 → insufficientBalance", () => {
    // 现场快照：链上 7.43962，票据 Total 10。
    expect(
      classifyPredictionReject({
        raw: REAL_REJECT,
        availableBalance: bn("7.43962"),
        cost: bn("10"),
      }),
    ).toBe("insufficientBalance");
  });

  it("链上余额够却仍被拒 → 排除余额，落到 approvalNotSynced", () => {
    expect(
      classifyPredictionReject({
        raw: REAL_REJECT,
        availableBalance: bn("500"),
        cost: bn("10"),
      }),
    ).toBe("approvalNotSynced");
  });

  it("余额恰好等于成本 → 不算余额不足（钱是够的）", () => {
    expect(
      classifyPredictionReject({ raw: REAL_REJECT, availableBalance: bn("10"), cost: bn("10") }),
    ).toBe("approvalNotSynced");
  });

  it("🔴 余额未知 → 保留模糊，绝不猜成 approvalNotSynced", () => {
    expect(
      classifyPredictionReject({ raw: REAL_REJECT, availableBalance: null, cost: bn("10") }),
    ).toBe("balanceOrApproval");
  });

  it("只提 allowance 的措辞同样命中（服务端两种原因合写一条）", () => {
    expect(
      classifyPredictionReject({
        raw: "insufficient allowance for maker",
        availableBalance: bn("500"),
        cost: bn("10"),
      }),
    ).toBe("approvalNotSynced");
  });

  it("无关拒绝原因 → unknown（不许被余额分支吞掉）", () => {
    expect(
      classifyPredictionReject({
        raw: "invalid tick size",
        availableBalance: bn("1"),
        cost: bn("10"),
      }),
    ).toBe("unknown");
  });

  it("没有原文 → unknown", () => {
    expect(classifyPredictionReject({ raw: null, availableBalance: bn("1"), cost: bn("10") })).toBe(
      "unknown",
    );
  });
});
