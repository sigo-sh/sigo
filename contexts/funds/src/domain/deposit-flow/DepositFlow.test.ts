import { describe, expect, it } from "vitest";

import {
  advanceDepositFlow,
  beginDepositFlow,
  DEPOSIT_FLOW_SLOW_AFTER_MS,
  depositFlowBlocksNewDeposit,
  depositFlowCreditEta,
  depositFlowLedgerPollMs,
  depositFlowPhase,
  depositFlowSlowAfterMs,
  depositFlowSlowAt,
  submittedDepositFlow,
  type DepositFlow,
} from "./DepositFlow";

const TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";
const SUBMITTED_AT = 1_790_676_221_168;
const CREDIT = { ledgerHash: TX, amount: "5.0", time: 1_790_676_225_382 };

function signing(): DepositFlow {
  return beginDepositFlow({
    amount: "5",
    asset: "USDC",
    sourceNetwork: "arbitrum",
    routeId: "legacy-bridge",
    origin: "wallet",
    maxFeeUsdc: "0",
    coreSystemAddress: null,
  });
}

const HYPEREVM_TX = "0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de";

function hyperEvmSigning(): DepositFlow {
  return beginDepositFlow({
    amount: "1",
    asset: "USDC",
    sourceNetwork: "hyperevm",
    routeId: "hyperevm",
    origin: "wallet",
    maxFeeUsdc: "0",
    coreSystemAddress: "0x2000000000000000000000000000000000000000",
  });
}

function hyperEvmCrediting(): DepositFlow {
  const next = advanceDepositFlow(hyperEvmSigning(), {
    type: "submitted",
    txHash: HYPEREVM_TX,
    submittedAt: SUBMITTED_AT,
  });
  if (next === null) throw new Error("unreachable");
  return next;
}

function crediting(): DepositFlow {
  const next = advanceDepositFlow(signing(), {
    type: "submitted",
    txHash: TX,
    submittedAt: SUBMITTED_AT,
  });
  if (next === null) throw new Error("unreachable");
  return next;
}

describe("DepositFlow 阶段推进", () => {
  it("发起即 signing", () => {
    expect(signing().stage).toBe("signing");
  });

  it("signing 收到 tx 上链 ⇒ crediting，记下 txHash 与 submittedAt", () => {
    const flow = crediting();
    expect(flow).toMatchObject({ stage: "crediting", txHash: TX, submittedAt: SUBMITTED_AT });
  });

  it("钱包拒签 ⇒ Flow 结束（null）", () => {
    expect(advanceDepositFlow(signing(), { type: "rejected" })).toBeNull();
  });

  it("crediting 匹配到账本条目 ⇒ credited，带账本实际到账额", () => {
    const flow = advanceDepositFlow(crediting(), { type: "credited", credit: CREDIT });
    expect(flow).toMatchObject({ stage: "credited", credit: CREDIT, txHash: TX });
  });

  it("自动桥（收款地址来源）没有签名阶段：桥 tx 上链即 crediting，之后照常可到账", () => {
    const flow = submittedDepositFlow(
      {
        amount: "12.5",
        asset: "USDC",
        sourceNetwork: "arbitrum",
        routeId: "cctp",
        origin: "receive-address",
        maxFeeUsdc: "0.2",
        coreSystemAddress: null,
      },
      { txHash: TX, submittedAt: SUBMITTED_AT },
    );
    expect(flow).toMatchObject({
      stage: "crediting",
      origin: "receive-address",
      txHash: TX,
      submittedAt: SUBMITTED_AT,
    });
    // 已上链的 Flow 不能再被「拒签」结束。
    expect(advanceDepositFlow(flow, { type: "rejected" })).toBe(flow);
    expect(advanceDepositFlow(flow, { type: "credited", credit: CREDIT })?.stage).toBe("credited");
  });

  it("用户结束（Start trading / Deposit more）⇒ null", () => {
    const credited = advanceDepositFlow(crediting(), { type: "credited", credit: CREDIT });
    expect(credited).not.toBeNull();
    expect(advanceDepositFlow(credited!, { type: "finished" })).toBeNull();
  });

  it("越级事件不改变 Flow：signing 不能直接 credited，crediting 不能被拒签结束", () => {
    const s = signing();
    expect(advanceDepositFlow(s, { type: "credited", credit: CREDIT })).toBe(s);
    const c = crediting();
    expect(advanceDepositFlow(c, { type: "rejected" })).toBe(c);
    expect(advanceDepositFlow(c, { type: "submitted", txHash: TX, submittedAt: 1 })).toBe(c);
  });
});

describe("depositFlowPhase：slow 派生", () => {
  it("signing / credited 原样", () => {
    expect(depositFlowPhase(signing(), SUBMITTED_AT + 10 * 60_000)).toBe("signing");
    const credited = advanceDepositFlow(crediting(), { type: "credited", credit: CREDIT })!;
    expect(depositFlowPhase(credited, SUBMITTED_AT + 10 * 60_000)).toBe("credited");
  });

  it("crediting 且未超过 3 分钟 ⇒ crediting（恰好 3 分钟仍是 crediting）", () => {
    expect(depositFlowPhase(crediting(), SUBMITTED_AT + 60_000)).toBe("crediting");
    expect(depositFlowPhase(crediting(), SUBMITTED_AT + DEPOSIT_FLOW_SLOW_AFTER_MS)).toBe(
      "crediting",
    );
  });

  it("crediting 且超过 3 分钟 ⇒ slow", () => {
    expect(depositFlowPhase(crediting(), SUBMITTED_AT + DEPOSIT_FLOW_SLOW_AFTER_MS + 1)).toBe(
      "slow",
    );
  });

  it("slow 不是终态：之后匹配到账本仍转 credited", () => {
    const late = SUBMITTED_AT + 10 * 60_000;
    const flow = crediting();
    expect(depositFlowPhase(flow, late)).toBe("slow");
    const credited = advanceDepositFlow(flow, { type: "credited", credit: CREDIT })!;
    expect(depositFlowPhase(credited, late)).toBe("credited");
  });

  it("depositFlowSlowAt 只对 crediting 给出切换时刻", () => {
    expect(depositFlowSlowAt(signing())).toBeNull();
    expect(depositFlowSlowAt(crediting())).toBe(SUBMITTED_AT + DEPOSIT_FLOW_SLOW_AFTER_MS + 1);
  });
});

describe("depositFlowBlocksNewDeposit：同一账户至多一条进行中的 Flow", () => {
  it.each([
    [null, false],
    ["signing", true],
    ["crediting", true],
    ["slow", true],
    ["credited", false],
    ["reverted", false],
  ] as const)("phase=%s ⇒ 挡住新充值=%s", (phase, blocked) => {
    expect(depositFlowBlocksNewDeposit(phase)).toBe(blocked);
  });

  it("未到账的 Flow 不能被用户收尾结束（Got it / 离开充值屏后仍在）", () => {
    const flow = crediting();
    expect(advanceDepositFlow(flow, { type: "finished" })).toBe(flow);
  });
});

describe("签名子步骤（HyperEVM USDC：approve → deposit，ADR-0158 决策 3）", () => {
  it("发起时没有子步骤（单签路线 / 尚不知是否要 approve）", () => {
    expect(hyperEvmSigning()).toMatchObject({ stage: "signing", signingStep: null });
  });

  it("signing 中可切子步骤；上链后子步骤不再生效", () => {
    const approving = advanceDepositFlow(hyperEvmSigning(), {
      type: "signingStep",
      step: "approve",
    });
    expect(approving).toMatchObject({ stage: "signing", signingStep: "approve" });
    const depositing = advanceDepositFlow(approving!, { type: "signingStep", step: "deposit" });
    expect(depositing).toMatchObject({ stage: "signing", signingStep: "deposit" });
    const c = hyperEvmCrediting();
    expect(advanceDepositFlow(c, { type: "signingStep", step: "approve" })).toBe(c);
  });

  it("approve 已签、deposit 被拒 ⇒ 照常按拒签结束（资金未动）", () => {
    const depositing = advanceDepositFlow(hyperEvmSigning(), {
      type: "signingStep",
      step: "deposit",
    })!;
    expect(advanceDepositFlow(depositing, { type: "rejected" })).toBeNull();
  });
});

describe("来源 tx 回滚（ADR-0158 决策 4）", () => {
  it("crediting 收到 sourceReverted ⇒ reverted 终态，保留 txHash 供失败页链接", () => {
    const flow = advanceDepositFlow(hyperEvmCrediting(), { type: "sourceReverted" });
    expect(flow).toMatchObject({ stage: "reverted", txHash: HYPEREVM_TX });
    expect(depositFlowPhase(flow!, SUBMITTED_AT + 10 * 60_000)).toBe("reverted");
    expect(depositFlowSlowAt(flow!)).toBeNull();
  });

  it("reverted 由用户确认结束；signing / credited 不吃 sourceReverted", () => {
    const reverted = advanceDepositFlow(hyperEvmCrediting(), { type: "sourceReverted" })!;
    expect(advanceDepositFlow(reverted, { type: "finished" })).toBeNull();
    expect(advanceDepositFlow(reverted, { type: "credited", credit: CREDIT })).toBe(reverted);
    const s = hyperEvmSigning();
    expect(advanceDepositFlow(s, { type: "sourceReverted" })).toBe(s);
    const credited = advanceDepositFlow(crediting(), { type: "credited", credit: CREDIT })!;
    expect(advanceDepositFlow(credited, { type: "sourceReverted" })).toBe(credited);
  });
});

describe("slow 阈值按 route（ADR-0158 决策 5）", () => {
  it("HyperEVM 60s，Arbitrum 两条 3 分钟", () => {
    expect(depositFlowSlowAfterMs("hyperevm")).toBe(60_000);
    expect(depositFlowSlowAfterMs("cctp")).toBe(DEPOSIT_FLOW_SLOW_AFTER_MS);
    expect(depositFlowSlowAfterMs("legacy-bridge")).toBe(DEPOSIT_FLOW_SLOW_AFTER_MS);
  });

  it("常规到账档位与阈值同源：HyperEVM 秒级，Arbitrum 约 1 分钟", () => {
    expect(depositFlowCreditEta("hyperevm")).toBe("seconds");
    expect(depositFlowCreditEta("cctp")).toBe("aboutAMinute");
    expect(depositFlowCreditEta("legacy-bridge")).toBe("aboutAMinute");
  });

  it("HyperEVM 超 60s 即 slow", () => {
    expect(depositFlowPhase(hyperEvmCrediting(), SUBMITTED_AT + 60_000)).toBe("crediting");
    expect(depositFlowPhase(hyperEvmCrediting(), SUBMITTED_AT + 60_001)).toBe("slow");
    expect(depositFlowSlowAt(hyperEvmCrediting())).toBe(SUBMITTED_AT + 60_001);
  });
});

describe("账本补查间隔（SIGLA-953）", () => {
  it("HyperEVM 恒 3 s", () => {
    expect(depositFlowLedgerPollMs("hyperevm", SUBMITTED_AT, SUBMITTED_AT)).toBe(3_000);
    expect(depositFlowLedgerPollMs("hyperevm", SUBMITTED_AT, SUBMITTED_AT + 600_000)).toBe(3_000);
  });

  it("Arbitrum 两条：常规窗口内 5 s，进入 slow 后 30 s，与 slow 阈值同源", () => {
    for (const routeId of ["cctp", "legacy-bridge"] as const) {
      const slowAfter = SUBMITTED_AT + DEPOSIT_FLOW_SLOW_AFTER_MS;
      expect(depositFlowLedgerPollMs(routeId, SUBMITTED_AT, slowAfter)).toBe(5_000);
      expect(depositFlowLedgerPollMs(routeId, SUBMITTED_AT, slowAfter + 1)).toBe(30_000);
    }
  });
});
