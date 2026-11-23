import { describe, expect, it } from "vitest";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import {
  advanceWithdrawalFlow,
  beginWithdrawalFlow,
  type WithdrawalFlow,
  type WithdrawalFlowRouteId,
} from "./WithdrawalFlow";
import {
  matchWithdrawalArrival,
  matchWithdrawalLedgerReceipt,
  USDC_SYSTEM_ADDRESS,
  verifyWithdrawalSubmission,
  type WithdrawalArrivalRecord,
} from "./withdrawalMatch";

// 实测样本见 docs/spikes/hl-withdraw-shape/FINDINGS.md（SIGLA-935）。
const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const OTHER = "0x1111111111111111111111111111111111111111";

const CCTP = {
  amount: "7",
  maxFeeUsdc: "0.2",
  signedNonce: "1790749555912",
  submittedAt: 1_790_749_555_907,
  ledger: {
    time: 1_790_749_557_533,
    hash: "0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba",
  },
  arrival: {
    txHash: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66",
    amount: "6.8",
    time: 1_790_749_566_000,
  },
} as const;

const LEGACY = {
  amount: "6",
  maxFeeUsdc: "1",
  signedNonce: "1790749589243",
  submittedAt: 1_790_749_589_242,
  arrival: {
    txHash: "0x59ac7c7e29fa3584bca15d3a44c8fce20b080cff6bcc9c1c5f64f2550b33c372",
    amount: "5",
    nonce: "1790749589243000",
    time: 1_790_749_805_000,
  },
} as const;

function processingFlow(
  routeId: WithdrawalFlowRouteId,
  sample: { amount: string; maxFeeUsdc: string; signedNonce: string; submittedAt: number },
  destination: string = MASTER,
): WithdrawalFlow {
  const flow = advanceWithdrawalFlow(
    beginWithdrawalFlow({
      amount: sample.amount,
      asset: "USDC",
      targetNetwork: "arbitrum",
      routeId,
      master: MASTER,
      destination,
      maxFeeUsdc: sample.maxFeeUsdc,
    }),
    {
      type: "accepted",
      amount: sample.amount,
      signedNonce: sample.signedNonce,
      submittedAt: sample.submittedAt,
    },
  );
  if (flow === null) throw new Error("unreachable");
  return flow;
}

function cctpSend(overrides: Partial<FundsLedgerEntry> = {}, delta = {}): FundsLedgerEntry {
  return {
    ...CCTP.ledger,
    delta: {
      type: "send",
      user: MASTER,
      destination: USDC_SYSTEM_ADDRESS,
      token: "USDC",
      amount: "7.0",
      nonce: CCTP.signedNonce,
      nativeTokenFee: "0.00002",
      ...delta,
    },
    ...overrides,
  };
}

const CCTP_RECEIPT = { ledgerHash: CCTP.ledger.hash, ledgerFee: null };

describe("matchWithdrawalLedgerReceipt — CCTP 出站 send 核实", () => {
  const flow = processingFlow("cctp", CCTP);

  it("master → 0x2000…0000 的 USDC send、nonce = 签名 nonce、金额 = 提交额 ⇒ 命中，返回小写 hash", () => {
    const upper = cctpSend({ hash: CCTP.ledger.hash.toUpperCase().replace("0X", "0x") });
    expect(matchWithdrawalLedgerReceipt(flow, [upper])).toEqual(CCTP_RECEIPT);
  });

  it("提交前的旧出账（超出时钟容差）不算", () => {
    expect(
      matchWithdrawalLedgerReceipt(flow, [cctpSend({ time: CCTP.submittedAt - 60_001 })]),
    ).toBe(null);
  });

  it("金额不吻合不算", () => {
    expect(matchWithdrawalLedgerReceipt(flow, [cctpSend({}, { amount: "6.8" })])).toBeNull();
  });

  it("nonce 不是本次签名的不算", () => {
    expect(
      matchWithdrawalLedgerReceipt(flow, [cctpSend({}, { nonce: "1790749555913" })]),
    ).toBeNull();
  });

  it("其他类型 delta 不算：入站 send（充值）、发往别处的 send、deposit、Legacy withdraw", () => {
    const entries: FundsLedgerEntry[] = [
      cctpSend({}, { user: OTHER, destination: MASTER }),
      cctpSend({}, { destination: OTHER }),
      { ...CCTP.ledger, delta: { type: "deposit", usdc: "7" } },
      {
        ...CCTP.ledger,
        delta: { type: "withdraw", usdc: "6", fee: "1", nonce: `${CCTP.signedNonce}000` },
      },
    ];
    expect(matchWithdrawalLedgerReceipt(flow, entries)).toBeNull();
  });

  it("Legacy Flow 不从账本取 HL 交易 hash（账本条目 finalize 后才出现、hash 即 Arbitrum tx）", () => {
    const legacy = processingFlow("legacy-bridge", LEGACY);
    expect(
      matchWithdrawalLedgerReceipt(legacy, [
        {
          time: 1_790_749_815_327,
          hash: LEGACY.arrival.txHash,
          delta: { type: "withdraw", usdc: "5.0", fee: "1.0", nonce: LEGACY.arrival.nonce },
        },
      ]),
    ).toBeNull();
  });

  it("已记下 hash 的 Flow 不再匹配", () => {
    const confirmed = advanceWithdrawalFlow(flow, {
      type: "ledgerConfirmed",
      ...CCTP_RECEIPT,
    });
    if (confirmed === null) throw new Error("unreachable");
    expect(matchWithdrawalLedgerReceipt(confirmed, [cctpSend()])).toBeNull();
  });
});

type ArbitrumArrivalRecord = Extract<
  WithdrawalArrivalRecord,
  { routeId: "cctp" | "legacy-bridge" }
>;

function cctpArrival(overrides: Partial<ArbitrumArrivalRecord> = {}): ArbitrumArrivalRecord {
  return {
    routeId: "cctp",
    txHash: CCTP.arrival.txHash,
    claimKey: `${CCTP.arrival.txHash}:19`,
    recipient: MASTER,
    amount: CCTP.arrival.amount,
    nonce: CCTP.signedNonce,
    time: CCTP.arrival.time,
    ...overrides,
  };
}

function legacyArrival(overrides: Partial<ArbitrumArrivalRecord> = {}): ArbitrumArrivalRecord {
  return {
    routeId: "legacy-bridge",
    txHash: LEGACY.arrival.txHash,
    claimKey: `${LEGACY.arrival.txHash}:21`,
    recipient: MASTER,
    amount: LEGACY.arrival.amount,
    nonce: LEGACY.arrival.nonce,
    time: LEGACY.arrival.time,
    ...overrides,
  };
}

describe("matchWithdrawalArrival — CCTP：Arbitrum mint，hookData nonce 精确关联", () => {
  const flow = processingFlow("cctp", CCTP);

  it("命中：展示链上实到额，claimKey 小写", () => {
    const upper = cctpArrival({ claimKey: `${CCTP.arrival.txHash.toUpperCase()}:19` });
    expect(matchWithdrawalArrival(flow, [upper], [])).toEqual({
      kind: "arrived",
      arrival: {
        txHash: CCTP.arrival.txHash,
        amount: "6.8",
        time: CCTP.arrival.time,
        claimKey: `${CCTP.arrival.txHash}:19`,
      },
    });
  });

  it("实到额落在 [提交额 − maxFee, 提交额] 都算（feeExecuted ≤ maxFee）", () => {
    expect(matchWithdrawalArrival(flow, [cctpArrival({ amount: "6.9" })], [])).not.toBeNull();
    expect(matchWithdrawalArrival(flow, [cctpArrival({ amount: "7" })], [])).not.toBeNull();
  });

  it("金额不吻合不算：低于提交额 − maxFee 或高于提交额", () => {
    expect(matchWithdrawalArrival(flow, [cctpArrival({ amount: "6.79" })], [])).toBeNull();
    expect(matchWithdrawalArrival(flow, [cctpArrival({ amount: "7.01" })], [])).toBeNull();
  });

  it("提交前的旧入账不算（超出时钟容差）", () => {
    expect(
      matchWithdrawalArrival(flow, [cctpArrival({ time: CCTP.submittedAt - 60_001 })], []),
    ).toBeNull();
  });

  it("已认领的 tx 不复用", () => {
    expect(matchWithdrawalArrival(flow, [cctpArrival()], [`${CCTP.arrival.txHash}:19`])).toBe(null);
  });

  it("nonce 不符、收款人不是 master、路线不同都不算", () => {
    expect(
      matchWithdrawalArrival(
        flow,
        [
          cctpArrival({ nonce: "1790749555913" }),
          cctpArrival({ recipient: OTHER }),
          { ...cctpArrival(), routeId: "legacy-bridge" },
        ],
        [],
      ),
    ).toBeNull();
  });

  it("结果未知（confirming）时目标链入账同样能认领", () => {
    expect(matchWithdrawalArrival(confirmingFlow("cctp", CCTP), [cctpArrival()], [])).toMatchObject(
      { kind: "arrived", arrival: { txHash: CCTP.arrival.txHash } },
    );
  });

  it("已到账的 Flow 不再匹配", () => {
    const arrived = advanceWithdrawalFlow(flow, {
      type: "arrived",
      arrival: { ...CCTP.arrival, claimKey: "x" },
    });
    if (arrived === null) throw new Error("unreachable");
    expect(matchWithdrawalArrival(arrived, [cctpArrival()], [])).toBeNull();
  });
});

describe("matchWithdrawalArrival — Legacy：FinalizedWithdrawal，nonce = 签名 nonce × 1000", () => {
  const flow = processingFlow("legacy-bridge", LEGACY);

  it("命中：实到额 = 提交额 − 1", () => {
    expect(matchWithdrawalArrival(flow, [legacyArrival()], [])).toMatchObject({
      kind: "arrived",
      arrival: { txHash: LEGACY.arrival.txHash, amount: "5" },
    });
  });

  it("nonce 直接等于签名 nonce（没 × 1000）不算", () => {
    expect(
      matchWithdrawalArrival(flow, [legacyArrival({ nonce: LEGACY.signedNonce })], []),
    ).toBeNull();
  });

  it("金额必须精确等于提交额 − fee", () => {
    expect(matchWithdrawalArrival(flow, [legacyArrival({ amount: "5.5" })], [])).toBeNull();
  });

  it("提交前的旧入账与已认领入账都不算", () => {
    expect(
      matchWithdrawalArrival(flow, [legacyArrival({ time: LEGACY.submittedAt - 60_001 })], []),
    ).toBeNull();
    expect(matchWithdrawalArrival(flow, [legacyArrival()], [`${LEGACY.arrival.txHash}:21`])).toBe(
      null,
    );
  });
});

/**
 * 结束跟踪后旧笔晚到（SIGLA-944）：结束的 Flow 不再轮询，它的入账不会进已认领列表；
 * 下一笔同路线同额的 Flow 能不能把它误认成自己的？Arbitrum 路线不能——链上带的 nonce 是精确关联键，
 * 时间 / 金额 / 认领去重之外还有这一道，所以不需要给已结束的 Flow 留 tombstone。
 */
describe("matchWithdrawalArrival — 结束跟踪后旧笔晚到不被下一笔认领（Arbitrum：nonce 精确关联）", () => {
  const ENDED_AT = 3_600_001;

  it("Legacy：上一笔结束跟踪后才到的 FinalizedWithdrawal（nonce 是上一笔的）⇒ 新 Flow 不认", () => {
    const next = processingFlow("legacy-bridge", {
      ...LEGACY,
      signedNonce: String(LEGACY.submittedAt + ENDED_AT),
      submittedAt: LEGACY.submittedAt + ENDED_AT,
    });
    const late = legacyArrival({ time: LEGACY.submittedAt + ENDED_AT + 10_000 });
    expect(matchWithdrawalArrival(next, [late], [])).toBeNull();
  });

  it("CCTP：上一笔晚到的 mint（hookData nonce 是上一笔的）⇒ 新 Flow 不认", () => {
    const next = processingFlow("cctp", {
      ...CCTP,
      signedNonce: String(CCTP.submittedAt + 1_800_001),
      submittedAt: CCTP.submittedAt + 1_800_001,
    });
    const late = cctpArrival({ time: CCTP.submittedAt + 1_800_001 + 10_000 });
    expect(matchWithdrawalArrival(next, [late], [])).toBeNull();
  });
});

const CONFIRMING_SINCE = 1_790_749_600_000;

function confirmingFlow(
  routeId: WithdrawalFlowRouteId,
  sample: { amount: string; maxFeeUsdc: string; signedNonce: string },
): WithdrawalFlow {
  const flow = advanceWithdrawalFlow(
    beginWithdrawalFlow({
      amount: sample.amount,
      asset: "USDC",
      targetNetwork: "arbitrum",
      routeId,
      master: MASTER,
      destination: MASTER,
      maxFeeUsdc: sample.maxFeeUsdc,
    }),
    {
      type: "unconfirmed",
      signedNonce: sample.signedNonce,
      submittedAt: Number(sample.signedNonce),
      confirmingSince: CONFIRMING_SINCE,
    },
  );
  if (flow === null) throw new Error("unreachable");
  return flow;
}

function legacyWithdraw(overrides: Partial<FundsLedgerEntry> = {}, delta = {}): FundsLedgerEntry {
  return {
    time: 1_790_749_815_327,
    hash: LEGACY.arrival.txHash,
    delta: { type: "withdraw", usdc: "5.0", fee: "1.0", nonce: LEGACY.arrival.nonce, ...delta },
    ...overrides,
  };
}

describe("verifyWithdrawalSubmission — 结果未知时由 HL 账本核实", () => {
  const cctp = confirmingFlow("cctp", CCTP);
  const legacy = confirmingFlow("legacy-bridge", LEGACY);
  const cctpDeadline = CONFIRMING_SINCE + 60_000;
  const legacyDeadline = CONFIRMING_SINCE + 900_000;

  it("CCTP 出站 send 命中 ⇒ 已发出，带 HL 交易 hash（窗口内、WS 推送都可判）", () => {
    expect(verifyWithdrawalSubmission(cctp, [cctpSend()], CONFIRMING_SINCE)).toEqual({
      kind: "sent",
      ...CCTP_RECEIPT,
    });
    expect(verifyWithdrawalSubmission(cctp, [cctpSend()], null)).toMatchObject({ kind: "sent" });
  });

  it("Legacy withdraw（nonce × 1000、usdc + fee = 提交额）命中 ⇒ 已发出，不给 HL 交易 hash", () => {
    expect(verifyWithdrawalSubmission(legacy, [legacyWithdraw()], null)).toEqual({
      kind: "sent",
      ledgerHash: null,
      ledgerFee: null,
    });
  });

  it("窗口内没查到 ⇒ 还不能下结论", () => {
    expect(verifyWithdrawalSubmission(cctp, [], cctpDeadline - 1)).toEqual({ kind: "pending" });
    expect(verifyWithdrawalSubmission(legacy, [], cctpDeadline)).toEqual({ kind: "pending" });
  });

  it("窗口结束后发起的完整读取仍没有 ⇒ 确认没发出", () => {
    expect(verifyWithdrawalSubmission(cctp, [], cctpDeadline)).toEqual({ kind: "notSent" });
    expect(verifyWithdrawalSubmission(legacy, [], legacyDeadline)).toEqual({ kind: "notSent" });
  });

  it("WS 增量推送（非完整读取）再晚也不能判没发出", () => {
    expect(verifyWithdrawalSubmission(cctp, [], null)).toEqual({ kind: "pending" });
  });

  it("不算数的条目不构成命中：旧出账、金额不吻合、nonce 不符、入站 send、别的路线的形态", () => {
    const entries: FundsLedgerEntry[] = [
      cctpSend({ time: Number(CCTP.signedNonce) - 60_001 }),
      cctpSend({}, { amount: "6.8" }),
      cctpSend({}, { nonce: "1790749555913" }),
      cctpSend({}, { user: OTHER, destination: MASTER }),
      legacyWithdraw({}, { nonce: `${CCTP.signedNonce}000` }),
    ];
    expect(verifyWithdrawalSubmission(cctp, entries, cctpDeadline)).toEqual({ kind: "notSent" });
    expect(
      verifyWithdrawalSubmission(
        legacy,
        [
          legacyWithdraw({}, { nonce: LEGACY.signedNonce }),
          legacyWithdraw({}, { usdc: "4.5" }),
          cctpSend({}, { nonce: LEGACY.signedNonce, amount: "6" }),
        ],
        legacyDeadline,
      ),
    ).toEqual({ kind: "notSent" });
  });

  it("非 confirming 的 Flow 不参与核实", () => {
    expect(
      verifyWithdrawalSubmission(processingFlow("cctp", CCTP), [cctpSend()], cctpDeadline),
    ).toEqual({ kind: "pending" });
  });

  it("confirming 的账本命中不经 matchWithdrawalLedgerReceipt（避免只记 hash 不转阶段）", () => {
    expect(matchWithdrawalLedgerReceipt(cctp, [cctpSend()])).toBeNull();
  });
});

describe("目的地址 ≠ master（ADR-0160）：账本按 master 核实，到账按目的地址匹配", () => {
  const DESTINATION = "0xab5801a7d398351b8be11c439e05c5b3259aec9b";

  function confirmingFlow(
    routeId: WithdrawalFlowRouteId,
    sample: { amount: string; maxFeeUsdc: string; signedNonce: string; submittedAt: number },
  ): WithdrawalFlow {
    const flow = advanceWithdrawalFlow(
      beginWithdrawalFlow({
        amount: sample.amount,
        asset: "USDC",
        targetNetwork: "arbitrum",
        routeId,
        master: MASTER,
        destination: DESTINATION,
        maxFeeUsdc: sample.maxFeeUsdc,
      }),
      {
        type: "unconfirmed",
        signedNonce: sample.signedNonce,
        submittedAt: sample.submittedAt,
        confirmingSince: sample.submittedAt + 1_000,
      },
    );
    if (flow === null) throw new Error("unreachable");
    return flow;
  }

  it("CCTP 回执：账本出账的发送方是 master（不是目的地址）⇒ 命中", () => {
    const flow = processingFlow("cctp", CCTP, DESTINATION);
    expect(matchWithdrawalLedgerReceipt(flow, [cctpSend()])).toEqual(CCTP_RECEIPT);
  });

  it("CCTP 回执：发送方是目的地址的出账不算（那是别人的账本）", () => {
    const flow = processingFlow("cctp", CCTP, DESTINATION);
    expect(matchWithdrawalLedgerReceipt(flow, [cctpSend({}, { user: DESTINATION })])).toBeNull();
  });

  it("CCTP confirming 核实：账本上 master 的出账 ⇒ 已发出", () => {
    expect(verifyWithdrawalSubmission(confirmingFlow("cctp", CCTP), [cctpSend()], null)).toEqual({
      kind: "sent",
      ...CCTP_RECEIPT,
    });
  });

  it("Legacy confirming 核实：master 账本上的 withdraw 条目 ⇒ 已发出", () => {
    const entry: FundsLedgerEntry = {
      time: 1_790_749_815_327,
      hash: LEGACY.arrival.txHash,
      delta: { type: "withdraw", usdc: "5.0", fee: "1.0", nonce: LEGACY.arrival.nonce },
    };
    expect(
      verifyWithdrawalSubmission(confirmingFlow("legacy-bridge", LEGACY), [entry], null),
    ).toEqual({ kind: "sent", ledgerHash: null, ledgerFee: null });
  });

  it("CCTP 到账：mint 给目的地址 ⇒ 命中；mint 给 master 不算", () => {
    const flow = processingFlow("cctp", CCTP, DESTINATION);
    expect(matchWithdrawalArrival(flow, [cctpArrival()], [])).toBeNull();
    expect(matchWithdrawalArrival(flow, [cctpArrival({ recipient: DESTINATION })], [])?.kind).toBe(
      "arrived",
    );
  });

  it("Legacy 到账：FinalizedWithdrawal.destination = 目的地址 ⇒ 命中；= master 不算", () => {
    const flow = processingFlow("legacy-bridge", LEGACY, DESTINATION);
    expect(matchWithdrawalArrival(flow, [legacyArrival()], [])).toBeNull();
    expect(
      matchWithdrawalArrival(flow, [legacyArrival({ recipient: DESTINATION })], [])?.kind,
    ).toBe("arrived");
  });
});
