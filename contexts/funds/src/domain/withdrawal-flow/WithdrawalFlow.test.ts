import { describe, expect, it } from "vitest";

import {
  advanceWithdrawalFlow,
  beginWithdrawalFlow,
  withdrawalConfirmingEta,
  withdrawalFlowArrivalEta,
  withdrawalFlowBlocksAutoDeposit,
  withdrawalFlowCanEndTracking,
  withdrawalFlowEndTrackingAt,
  withdrawalFlowFee,
  withdrawalFlowNextChangeAt,
  withdrawalFlowPhase,
  withdrawalFlowPhaseChangeAt,
  withdrawalFlowUnverifiedReason,
  type WithdrawalFlow,
  type WithdrawalFlowRouteId,
} from "./WithdrawalFlow";

// 实测样本见 docs/spikes/hl-withdraw-shape/FINDINGS.md（SIGLA-935，CCTP run1）。
const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const SIGNED_NONCE = "1790749555912";
const SUBMITTED_AT = 1_790_749_557_500;
const LEDGER_HASH = "0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba";
const ARRIVAL = {
  txHash: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66",
  amount: "6.8",
  time: 1_790_749_566_000,
  claimKey: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66:19",
} as const;

function signing(routeId: WithdrawalFlowRouteId = "cctp"): WithdrawalFlow {
  return beginWithdrawalFlow({
    amount: "7",
    asset: "USDC",
    targetNetwork: routeId === "hyperevm" ? "hyperevm" : "arbitrum",
    routeId,
    master: MASTER,
    destination: MASTER,
    maxFeeUsdc: routeId === "cctp" ? "0.2" : routeId === "hyperevm" ? "0" : "1",
  });
}

function advance(flow: WithdrawalFlow, ...events: Parameters<typeof advanceWithdrawalFlow>[1][]) {
  let current: WithdrawalFlow | null = flow;
  for (const event of events) {
    if (current === null) throw new Error("flow ended early");
    current = advanceWithdrawalFlow(current, event);
  }
  return current;
}

function processing(routeId: WithdrawalFlowRouteId = "cctp"): WithdrawalFlow {
  const next = advance(signing(routeId), {
    type: "accepted",
    amount: "7",
    signedNonce: SIGNED_NONCE,
    submittedAt: SUBMITTED_AT,
  });
  if (next === null) throw new Error("unreachable");
  return next;
}

const CONFIRMING_SINCE = 1_790_749_600_000;

function confirming(routeId: WithdrawalFlowRouteId = "cctp"): WithdrawalFlow {
  const next = advance(signing(routeId), {
    type: "unconfirmed",
    signedNonce: SIGNED_NONCE,
    submittedAt: Number(SIGNED_NONCE),
    confirmingSince: CONFIRMING_SINCE,
  });
  if (next === null) throw new Error("unreachable");
  return next;
}

describe("WithdrawalFlow 阶段推进", () => {
  it("发起即 signing，签名进度随执行计划更新", () => {
    const flow = advance(signing(), {
      type: "signingProgress",
      step: { phase: "transfer", step: 1, total: 2 },
    });
    expect(flow).toMatchObject({
      stage: "signing",
      signingStep: { phase: "transfer", step: 1, total: 2 },
    });
  });

  it("HyperCore 接受 ⇒ processing，记下签名 nonce 与提交时刻，签名进度不再保留", () => {
    const flow = processing();
    expect(flow).toMatchObject({
      stage: "processing",
      signedNonce: SIGNED_NONCE,
      submittedAt: SUBMITTED_AT,
      ledgerHash: null,
    });
    expect(flow).not.toHaveProperty("signingStep");
  });

  it("提交未成立 ⇒ Flow 结束（null）", () => {
    expect(advanceWithdrawalFlow(signing(), { type: "abandoned" })).toBeNull();
  });

  it("账本核实命中 ⇒ 记下 HL 交易 hash，阶段不变", () => {
    expect(
      advance(processing(), { type: "ledgerConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null }),
    ).toMatchObject({ stage: "processing", ledgerHash: LEDGER_HASH });
  });

  it("目标链入账命中 ⇒ arrived；finish ⇒ 结束", () => {
    const arrived = advance(processing(), { type: "arrived", arrival: ARRIVAL });
    expect(arrived).toMatchObject({ stage: "arrived", arrival: ARRIVAL });
    expect(advance(processing(), { type: "arrived", arrival: ARRIVAL }, { type: "finished" })).toBe(
      null,
    );
  });

  it("到账先于账本 hash 到达（刷新后补查）⇒ 已到账后仍补记 hash", () => {
    expect(
      advance(
        processing(),
        { type: "arrived", arrival: ARRIVAL },
        { type: "ledgerConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null },
      ),
    ).toMatchObject({ stage: "arrived", ledgerHash: LEDGER_HASH });
  });
});

describe("WithdrawalFlow 结果未知 ⇒ confirming，由 HL 账本核实", () => {
  it("unknown ⇒ confirming：记下签名 nonce、提交时刻下界与核实起点，金额沿用意图", () => {
    const flow = confirming();
    expect(flow).toMatchObject({
      stage: "confirming",
      amount: "7",
      signedNonce: SIGNED_NONCE,
      submittedAt: Number(SIGNED_NONCE),
      confirmingSince: CONFIRMING_SINCE,
      ledgerHash: null,
    });
    expect(flow).not.toHaveProperty("signingStep");
  });

  it("核实命中 ⇒ processing，记下 HL 交易 hash，不再带核实起点", () => {
    const flow = advance(confirming(), {
      type: "submissionConfirmed",
      ledgerHash: LEDGER_HASH,
      ledgerFee: null,
    });
    expect(flow).toMatchObject({ stage: "processing", ledgerHash: LEDGER_HASH });
    expect(flow).not.toHaveProperty("confirmingSince");
  });

  it("Legacy 核实命中（账本不给 HL 交易 hash）⇒ processing，hash 为 null", () => {
    expect(
      advance(confirming("legacy-bridge"), {
        type: "submissionConfirmed",
        ledgerHash: null,
        ledgerFee: null,
      }),
    ).toMatchObject({ stage: "processing", ledgerHash: null });
  });

  it("确认没发出 ⇒ Flow 结束", () => {
    expect(advanceWithdrawalFlow(confirming(), { type: "confirmedNotSent" })).toBeNull();
  });

  it("核实中目标链先入账（钱到了即已发出）⇒ 直接 arrived", () => {
    expect(advance(confirming(), { type: "arrived", arrival: ARRIVAL })).toMatchObject({
      stage: "arrived",
      arrival: ARRIVAL,
    });
  });
});

describe("WithdrawalFlow confirming 派生 unverified（窗口 + 宽限到期仍无定论）", () => {
  it("CCTP：窗口 60 s + 宽限 30 s 内都是 confirming，之后 unverified", () => {
    const flow = confirming("cctp");
    expect(withdrawalFlowPhase(flow, CONFIRMING_SINCE + 90_000)).toBe("confirming");
    expect(withdrawalFlowPhase(flow, CONFIRMING_SINCE + 90_001)).toBe("unverified");
    expect(withdrawalFlowPhaseChangeAt(flow)).toBe(CONFIRMING_SINCE + 90_001);
  });

  it("Legacy：账本要等 finalize，窗口 15 min", () => {
    const flow = confirming("legacy-bridge");
    expect(withdrawalFlowPhase(flow, CONFIRMING_SINCE + 600_000)).toBe("confirming");
    expect(withdrawalFlowPhase(flow, CONFIRMING_SINCE + 930_001)).toBe("unverified");
  });

  it("unverified 不是终态：之后核实命中照样转 processing", () => {
    const flow = advance(confirming(), {
      type: "submissionConfirmed",
      ledgerHash: LEDGER_HASH,
      ledgerFee: null,
    });
    if (flow === null) throw new Error("unreachable");
    expect(withdrawalFlowPhase(flow, CONFIRMING_SINCE + 120_000)).toBe("processing");
  });
});

describe("WithdrawalFlow 越级事件不生效（原样返回同一引用）", () => {
  const cases: [string, WithdrawalFlow, Parameters<typeof advanceWithdrawalFlow>[1]][] = [
    ["签名中直接到账", signing(), { type: "arrived", arrival: ARRIVAL }],
    [
      "签名中记账本 hash",
      signing(),
      { type: "ledgerConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null },
    ],
    ["签名中用户结束", signing(), { type: "finished" }],
    ["已接受后被放弃", processing(), { type: "abandoned" }],
    [
      "已接受后再次接受",
      processing(),
      { type: "accepted", amount: "7", signedNonce: "1", submittedAt: 1 },
    ],
    [
      "已接受后签名进度",
      processing(),
      { type: "signingProgress", step: { phase: "withdraw", step: 1, total: 1 } },
    ],
    ["处理中用户结束", processing(), { type: "finished" }],
    [
      "签名中核实命中",
      signing(),
      { type: "submissionConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null },
    ],
    ["签名中确认没发出", signing(), { type: "confirmedNotSent" }],
    ["处理中确认没发出", processing(), { type: "confirmedNotSent" }],
    [
      "处理中再核实命中",
      processing(),
      { type: "submissionConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null },
    ],
    [
      "已接受后结果未知",
      processing(),
      { type: "unconfirmed", signedNonce: "1", submittedAt: 1, confirmingSince: 1 },
    ],
    ["核实中被放弃", confirming(), { type: "abandoned" }],
    ["核实中用户结束（只有核实结论能结束）", confirming(), { type: "finished" }],
    [
      "核实中只记 hash（须走核实结论）",
      confirming(),
      { type: "ledgerConfirmed", ledgerHash: "0x1", ledgerFee: null },
    ],
    [
      "核实中再次接受",
      confirming(),
      { type: "accepted", amount: "7", signedNonce: "1", submittedAt: 1 },
    ],
  ];

  it.each(cases)("%s", (_name, flow, event) => {
    expect(advanceWithdrawalFlow(flow, event)).toBe(flow);
  });

  it("已到账后再来一笔入账不覆盖；已有 hash 不被覆盖", () => {
    const arrived = advance(
      processing(),
      { type: "ledgerConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: null },
      { type: "arrived", arrival: ARRIVAL },
    );
    if (arrived === null) throw new Error("unreachable");
    expect(
      advanceWithdrawalFlow(arrived, { type: "arrived", arrival: { ...ARRIVAL, amount: "1" } }),
    ).toBe(arrived);
    expect(
      advanceWithdrawalFlow(arrived, {
        type: "ledgerConfirmed",
        ledgerHash: "0x1",
        ledgerFee: null,
      }),
    ).toBe(arrived);
  });
});

describe("WithdrawalFlow slow 派生（按路线取阈值）", () => {
  it("CCTP：超 5 分钟才 slow（恰好 5 分钟仍是 processing）", () => {
    const flow = processing("cctp");
    expect(withdrawalFlowPhase(flow, SUBMITTED_AT + 300_000)).toBe("processing");
    expect(withdrawalFlowPhase(flow, SUBMITTED_AT + 300_001)).toBe("slow");
    expect(withdrawalFlowPhaseChangeAt(flow)).toBe(SUBMITTED_AT + 300_001);
  });

  it("Legacy：常规要 4–6 分钟，超 10 分钟才 slow", () => {
    const flow = processing("legacy-bridge");
    expect(withdrawalFlowPhase(flow, SUBMITTED_AT + 360_000)).toBe("processing");
    expect(withdrawalFlowPhase(flow, SUBMITTED_AT + 600_001)).toBe("slow");
  });

  it("slow 不是终态：之后目标链入账照样转 arrived", () => {
    const flow = processing("cctp");
    const later = SUBMITTED_AT + 3_600_000;
    expect(withdrawalFlowPhase(flow, later)).toBe("slow");
    const arrived = advance(flow, { type: "arrived", arrival: ARRIVAL });
    if (arrived === null) throw new Error("unreachable");
    expect(withdrawalFlowPhase(arrived, later)).toBe("arrived");
    expect(withdrawalFlowPhaseChangeAt(arrived)).toBeNull();
  });

  it("signing 不派生 slow", () => {
    expect(withdrawalFlowPhase(signing(), Number.MAX_SAFE_INTEGER)).toBe("signing");
    expect(withdrawalFlowPhaseChangeAt(signing())).toBeNull();
  });
});

describe("WithdrawalFlow 结束跟踪（SIGLA-944：判据失配不能永久占名额）", () => {
  const LEGACY_END_AFTER = 3_600_000;

  it("Legacy：超 60 分钟才可结束（恰好 60 分钟仍不可），阈值前 trackingEnded 原样返回", () => {
    const flow = processing("legacy-bridge");
    expect(withdrawalFlowPhase(flow, SUBMITTED_AT + LEGACY_END_AFTER)).toBe("slow");
    expect(withdrawalFlowCanEndTracking(flow, SUBMITTED_AT + LEGACY_END_AFTER)).toBe(false);
    expect(
      advanceWithdrawalFlow(flow, {
        type: "trackingEnded",
        nowMs: SUBMITTED_AT + LEGACY_END_AFTER,
      }),
    ).toBe(flow);
    expect(withdrawalFlowCanEndTracking(flow, SUBMITTED_AT + LEGACY_END_AFTER + 1)).toBe(true);
    expect(
      advanceWithdrawalFlow(flow, {
        type: "trackingEnded",
        nowMs: SUBMITTED_AT + LEGACY_END_AFTER + 1,
      }),
    ).toBeNull();
  });

  it("按路线取阈值：CCTP 30 分钟、HyperEVM 15 分钟", () => {
    expect(withdrawalFlowEndTrackingAt(processing("cctp"))).toBe(SUBMITTED_AT + 1_800_001);
    expect(withdrawalFlowEndTrackingAt(processing("hyperevm"))).toBe(SUBMITTED_AT + 900_001);
  });

  it("不等到账的阶段不可结束：signing / confirming / arrived / 到账复查翻转", () => {
    const late = Number.MAX_SAFE_INTEGER;
    const arrived = advance(processing(), { type: "arrived", arrival: ARRIVAL });
    const held = advance(processing("hyperevm"), {
      type: "arrivalHeld",
      arrival: SYSTEM_TX_ARRIVAL,
    });
    for (const flow of [signing(), confirming(), confirming("legacy-bridge"), arrived, held]) {
      if (flow === null) throw new Error("unreachable");
      expect(withdrawalFlowEndTrackingAt(flow)).toBeNull();
      expect(withdrawalFlowCanEndTracking(flow, late)).toBe(false);
      expect(advanceWithdrawalFlow(flow, { type: "trackingEnded", nowMs: late })).toBe(flow);
    }
  });

  it("finished 仍不能结束普通 processing（结束跟踪只走带时间守卫的 trackingEnded）", () => {
    const flow = processing("legacy-bridge");
    expect(advanceWithdrawalFlow(flow, { type: "finished" })).toBe(flow);
  });

  it("结束后不再有 Flow：自动入金桥放行，之后的到账事件无处可落", () => {
    const flow = processing("legacy-bridge");
    expect(withdrawalFlowBlocksAutoDeposit(withdrawalFlowPhase(flow, SUBMITTED_AT))).toBe(true);
    const ended = advanceWithdrawalFlow(flow, {
      type: "trackingEnded",
      nowMs: SUBMITTED_AT + LEGACY_END_AFTER + 1,
    });
    expect(ended).toBeNull();
    // 壳 / store 只在有 Flow 时推进（没有 Flow 即 phase null）：结束后到账事件不再生效。
    expect(withdrawalFlowBlocksAutoDeposit(null)).toBe(false);
    expect(() =>
      advance(
        flow,
        { type: "trackingEnded", nowMs: SUBMITTED_AT + LEGACY_END_AFTER + 1 },
        { type: "arrived", arrival: ARRIVAL },
      ),
    ).toThrow("flow ended early");
  });

  it("下一次重渲染时刻：先 slow，再可结束跟踪，之后不再排", () => {
    const flow = processing("legacy-bridge");
    expect(withdrawalFlowNextChangeAt(flow, SUBMITTED_AT)).toBe(SUBMITTED_AT + 600_001);
    expect(withdrawalFlowNextChangeAt(flow, SUBMITTED_AT + 600_001)).toBe(
      SUBMITTED_AT + LEGACY_END_AFTER + 1,
    );
    expect(withdrawalFlowNextChangeAt(flow, SUBMITTED_AT + LEGACY_END_AFTER + 1)).toBeNull();
    expect(withdrawalFlowNextChangeAt(confirming(), CONFIRMING_SINCE)).toBe(
      CONFIRMING_SINCE + 90_001,
    );
  });
});

describe("withdrawalFlowFee", () => {
  it("手续费 = 提交额 − 链上实到额（BigNumber 精确）；未到账为 null", () => {
    const arrived = advance(processing(), { type: "arrived", arrival: ARRIVAL });
    if (arrived === null) throw new Error("unreachable");
    expect(withdrawalFlowFee(arrived)).toEqual({ amount: "0.2", asset: "USDC" });
    expect(withdrawalFlowFee(processing())).toBeNull();
  });
});

// HyperEVM（ADR-0159）：system tx 到账；账本 nativeTokenFee 作回执手续费；到账后复查翻转 ⇒ unverified。
const SYSTEM_TX_ARRIVAL = {
  txHash: "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0",
  amount: "7",
  time: 1_790_749_559_000,
  claimKey: "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0",
} as const;
const HYPE_FEE = { amount: "0.00002", asset: "HYPE" } as const;

describe("WithdrawalFlow HyperEVM 路线", () => {
  it("时长：slow 60 s、核实窗口 60 s；档位秒级 / 一分钟内有结论", () => {
    expect(withdrawalFlowPhase(processing("hyperevm"), SUBMITTED_AT + 60_000)).toBe("processing");
    expect(withdrawalFlowPhase(processing("hyperevm"), SUBMITTED_AT + 60_001)).toBe("slow");
    expect(withdrawalFlowPhase(confirming("hyperevm"), CONFIRMING_SINCE + 90_000)).toBe(
      "confirming",
    );
    expect(withdrawalFlowPhase(confirming("hyperevm"), CONFIRMING_SINCE + 90_001)).toBe(
      "unverified",
    );
    expect(withdrawalFlowArrivalEta("hyperevm")).toBe("seconds");
    expect(withdrawalFlowArrivalEta("cctp")).toBe("aboutAMinute");
    expect(withdrawalFlowArrivalEta("legacy-bridge")).toBe("aboutFiveMinutes");
    expect(withdrawalConfirmingEta("hyperevm")).toBe("underAMinute");
    expect(withdrawalConfirmingEta("legacy-bridge")).toBe("upToFifteenMinutes");
  });

  it("回执手续费取账本上的 HYPE（不按 USDC 差额算）；账本没核实到为 null", () => {
    const withFee = advance(
      processing("hyperevm"),
      { type: "ledgerConfirmed", ledgerHash: LEDGER_HASH, ledgerFee: HYPE_FEE },
      { type: "arrived", arrival: SYSTEM_TX_ARRIVAL },
    );
    if (withFee === null) throw new Error("unreachable");
    expect(withdrawalFlowFee(withFee)).toEqual(HYPE_FEE);
    const withoutLedger = advance(processing("hyperevm"), {
      type: "arrived",
      arrival: SYSTEM_TX_ARRIVAL,
    });
    if (withoutLedger === null) throw new Error("unreachable");
    expect(withdrawalFlowFee(withoutLedger)).toBeNull();
  });

  it("到账后复查翻转 ⇒ 停在 processing、派生 unverified（来由 arrival），不再派生 slow", () => {
    const held = advance(processing("hyperevm"), {
      type: "arrivalHeld",
      arrival: SYSTEM_TX_ARRIVAL,
    });
    if (held === null) throw new Error("unreachable");
    expect(held).toMatchObject({ stage: "processing", heldArrival: SYSTEM_TX_ARRIVAL });
    expect(withdrawalFlowPhase(held, SUBMITTED_AT)).toBe("unverified");
    expect(withdrawalFlowPhase(held, SUBMITTED_AT + 3_600_000)).toBe("unverified");
    expect(withdrawalFlowPhaseChangeAt(held)).toBeNull();
    expect(withdrawalFlowUnverifiedReason(held, SUBMITTED_AT)).toBe("arrival");
  });

  it("复查翻转后不转 arrived；用户确认后可结束 Flow（不永久占名额）", () => {
    const held = advance(processing("hyperevm"), {
      type: "arrivalHeld",
      arrival: SYSTEM_TX_ARRIVAL,
    });
    if (held === null) throw new Error("unreachable");
    expect(advanceWithdrawalFlow(held, { type: "arrived", arrival: SYSTEM_TX_ARRIVAL })).toBe(held);
    expect(advanceWithdrawalFlow(held, { type: "finished" })).toBeNull();
  });

  it("结果未知时复查翻转 ⇒ 同样证明已发出，转 processing 并派生 unverified", () => {
    const held = advance(confirming("hyperevm"), {
      type: "arrivalHeld",
      arrival: SYSTEM_TX_ARRIVAL,
    });
    expect(held).toMatchObject({ stage: "processing", heldArrival: SYSTEM_TX_ARRIVAL });
    expect(held).not.toHaveProperty("confirmingSince");
  });

  it("confirming 的 unverified 来由是 submission", () => {
    expect(withdrawalFlowUnverifiedReason(confirming("hyperevm"), CONFIRMING_SINCE + 90_001)).toBe(
      "submission",
    );
    expect(withdrawalFlowUnverifiedReason(processing("hyperevm"), SUBMITTED_AT)).toBeNull();
  });
});

describe("withdrawalFlowBlocksAutoDeposit：提现在途时内嵌自动桥不触发（ADR-0160 决策 5）", () => {
  it.each([
    [null, false],
    ["signing", true],
    ["confirming", true],
    ["processing", true],
    ["slow", true],
    ["unverified", true],
    ["arrived", true],
  ] as const)("phase=%s ⇒ 挡住自动桥=%s", (phase, blocked) => {
    expect(withdrawalFlowBlocksAutoDeposit(phase)).toBe(blocked);
  });
});
