import { describe, expect, it } from "vitest";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import { advanceWithdrawalFlow, beginWithdrawalFlow, type WithdrawalFlow } from "./WithdrawalFlow";
import {
  matchWithdrawalArrival,
  matchWithdrawalLedgerReceipt,
  USDC_SYSTEM_ADDRESS,
  verifyWithdrawalSubmission,
  type WithdrawalArrivalRecord,
} from "./withdrawalMatch";

const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const OTHER = "0x1111111111111111111111111111111111111111";
const CONFIRMING_SINCE = 1_790_749_600_000;

/** 对照组：一条 CCTP Flow 与它在 Arbitrum 上的入账（docs/spikes/hl-withdraw-shape/FINDINGS.md，SIGLA-935）。 */
const CCTP_ARRIVAL: WithdrawalArrivalRecord = {
  routeId: "cctp",
  txHash: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66",
  claimKey: "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66:19",
  recipient: MASTER,
  amount: "6.8",
  nonce: "1790749555912",
  time: 1_790_749_566_000,
};

function cctpProcessingFlow(): WithdrawalFlow {
  const flow = advanceWithdrawalFlow(
    beginWithdrawalFlow({
      amount: "7",
      asset: "USDC",
      targetNetwork: "arbitrum",
      routeId: "cctp",
      master: MASTER,
      destination: MASTER,
      maxFeeUsdc: "0.2",
    }),
    { type: "accepted", amount: "7", signedNonce: "1790749555912", submittedAt: 1_790_749_555_907 },
  );
  if (flow === null) throw new Error("unreachable");
  return flow;
}

// 实测样本见 docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md（同一窗口内先 CCTP 后 HyperEVM 各提 1 USDC）。
const HYPEREVM = {
  amount: "1",
  maxFeeUsdc: "0",
  signedNonce: "1790920031230",
  submittedAt: 1_790_920_032_900,
  ledger: {
    time: 1_790_920_033_530,
    hash: "0x562c0e50aa11bb22cc33dd44ee55ff6600778899aabbccddeeff00112cc29d93",
  },
  arrival: {
    txHash: "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0",
    time: 1_790_920_034_000,
  },
} as const;
/**
 * 同窗口的 CCTP 提现出账：字段与 HyperEVM 完全同形，只有 nonce 不同（FINDINGS 结论 1）。实测样本两笔相隔 69 s，
 * 这里把它挪进时间容差内，让 nonce 成为唯一能区分的字段。
 */
const SAME_WINDOW_CCTP_SEND: FundsLedgerEntry = {
  time: 1_790_920_030_000,
  hash: "0x134243ec00112233445566778899aabbccddeeff00112233445566778c23b1a",
  delta: {
    type: "send",
    user: MASTER,
    destination: USDC_SYSTEM_ADDRESS,
    token: "USDC",
    amount: "1.0",
    nonce: "1790919962173",
    nativeTokenFee: "0.00002",
  },
};

function hyperEvmFlow(stage: "processing" | "confirming"): WithdrawalFlow {
  const begun = beginWithdrawalFlow({
    amount: HYPEREVM.amount,
    asset: "USDC",
    targetNetwork: "hyperevm",
    routeId: "hyperevm",
    master: MASTER,
    destination: MASTER,
    maxFeeUsdc: HYPEREVM.maxFeeUsdc,
  });
  const flow = advanceWithdrawalFlow(
    begun,
    stage === "processing"
      ? {
          type: "accepted",
          amount: HYPEREVM.amount,
          signedNonce: HYPEREVM.signedNonce,
          submittedAt: HYPEREVM.submittedAt,
        }
      : {
          type: "unconfirmed",
          signedNonce: HYPEREVM.signedNonce,
          submittedAt: Number(HYPEREVM.signedNonce),
          confirmingSince: CONFIRMING_SINCE,
        },
  );
  if (flow === null) throw new Error("unreachable");
  return flow;
}

function hyperEvmSend(delta = {}): FundsLedgerEntry {
  return {
    ...HYPEREVM.ledger,
    delta: {
      type: "send",
      user: MASTER,
      destination: USDC_SYSTEM_ADDRESS,
      token: "USDC",
      amount: "1.0",
      nonce: HYPEREVM.signedNonce,
      nativeTokenFee: "0.00002",
      ...delta,
    },
  };
}

type HyperEvmArrivalRecord = Extract<WithdrawalArrivalRecord, { routeId: "hyperevm" }>;

function hyperEvmArrival(overrides: Partial<HyperEvmArrivalRecord> = {}): HyperEvmArrivalRecord {
  return {
    routeId: "hyperevm",
    txHash: HYPEREVM.arrival.txHash,
    claimKey: HYPEREVM.arrival.txHash,
    recipient: MASTER,
    amount: "1",
    time: HYPEREVM.arrival.time,
    targetCheck: "clear",
    ...overrides,
  };
}

describe("HyperEVM 账本核实只认签名 nonce（ADR-0159 决策 2）", () => {
  const HYPEREVM_RECEIPT = {
    ledgerHash: HYPEREVM.ledger.hash,
    ledgerFee: { amount: "0.00002", asset: "HYPE" },
  };

  it("命中本笔出账：回执带 HL 交易 hash 与账本上的 HYPE 手续费", () => {
    expect(matchWithdrawalLedgerReceipt(hyperEvmFlow("processing"), [hyperEvmSend()])).toEqual(
      HYPEREVM_RECEIPT,
    );
  });

  it("同窗口同额的 CCTP 出账（字段完全同形、nonce 不同）不误中", () => {
    const flow = hyperEvmFlow("processing");
    expect(matchWithdrawalLedgerReceipt(flow, [SAME_WINDOW_CCTP_SEND])).toBeNull();
    expect(matchWithdrawalLedgerReceipt(flow, [SAME_WINDOW_CCTP_SEND, hyperEvmSend()])).toEqual(
      HYPEREVM_RECEIPT,
    );
  });

  it("账本没给 nativeTokenFee 时只记 hash，不编造手续费", () => {
    expect(
      matchWithdrawalLedgerReceipt(hyperEvmFlow("processing"), [
        hyperEvmSend({ nativeTokenFee: null }),
      ]),
    ).toEqual({ ledgerHash: HYPEREVM.ledger.hash, ledgerFee: null });
  });

  it("结果未知：本笔出账 ⇒ 已发出；只有同窗口 CCTP 出账 ⇒ 窗口后判没发出", () => {
    const flow = hyperEvmFlow("confirming");
    expect(verifyWithdrawalSubmission(flow, [hyperEvmSend()], null)).toEqual({
      kind: "sent",
      ...HYPEREVM_RECEIPT,
    });
    expect(
      verifyWithdrawalSubmission(flow, [SAME_WINDOW_CCTP_SEND], CONFIRMING_SINCE + 60_000),
    ).toEqual({ kind: "notSent" });
  });
});

describe("matchWithdrawalArrival — HyperEVM：system tx transfer(master, amount)（ADR-0159 决策 3）", () => {
  const flow = hyperEvmFlow("processing");

  it("命中：system tx hash 作 claimKey，到账额 = 提交额", () => {
    expect(matchWithdrawalArrival(flow, [hyperEvmArrival()], [])).toEqual({
      kind: "arrived",
      arrival: {
        txHash: HYPEREVM.arrival.txHash,
        amount: "1",
        time: HYPEREVM.arrival.time,
        claimKey: HYPEREVM.arrival.txHash,
      },
    });
  });

  it("结果未知（confirming）时 system tx 同样能认领", () => {
    expect(
      matchWithdrawalArrival(hyperEvmFlow("confirming"), [hyperEvmArrival()], []),
    ).toMatchObject({ kind: "arrived" });
  });

  it("到账后复查翻转 ⇒ held，不宣称已到账", () => {
    expect(
      matchWithdrawalArrival(flow, [hyperEvmArrival({ targetCheck: "blocked" })], []),
    ).toMatchObject({ kind: "held", arrival: { txHash: HYPEREVM.arrival.txHash } });
  });

  it("提交前的旧 system tx 不算（早于 submittedAt − 60s）", () => {
    expect(
      matchWithdrawalArrival(flow, [hyperEvmArrival({ time: HYPEREVM.submittedAt - 60_001 })], []),
    ).toBeNull();
  });

  it("金额不严格相等不算（路线不扣 USDC）", () => {
    expect(
      matchWithdrawalArrival(
        flow,
        [hyperEvmArrival({ amount: "0.999999" }), hyperEvmArrival({ amount: "1.000001" })],
        [],
      ),
    ).toBeNull();
  });

  it("收款人不是 master 不算", () => {
    expect(matchWithdrawalArrival(flow, [hyperEvmArrival({ recipient: OTHER })], [])).toBeNull();
  });

  it("已认领的 system tx hash 不复用", () => {
    expect(matchWithdrawalArrival(flow, [hyperEvmArrival()], [HYPEREVM.arrival.txHash])).toBeNull();
  });

  it("路线不交叉：Arbitrum 入账不认 HyperEVM Flow，system tx 不认 CCTP Flow", () => {
    expect(
      matchWithdrawalArrival(
        flow,
        [{ ...CCTP_ARRIVAL, amount: "1", time: HYPEREVM.arrival.time }],
        [],
      ),
    ).toBeNull();
    expect(
      matchWithdrawalArrival(
        cctpProcessingFlow(),
        [hyperEvmArrival({ amount: "6.8", time: CCTP_ARRIVAL.time })],
        [],
      ),
    ).toBeNull();
  });

  it("已 held 的 Flow 不再匹配（结论已定，不被后续轮询改判）", () => {
    const held = advanceWithdrawalFlow(flow, {
      type: "arrivalHeld",
      arrival: { ...HYPEREVM.arrival, amount: "1", claimKey: HYPEREVM.arrival.txHash },
    });
    if (held === null) throw new Error("unreachable");
    expect(matchWithdrawalArrival(held, [hyperEvmArrival()], [])).toBeNull();
  });
});

/**
 * 结束跟踪后旧笔晚到（SIGLA-944）的已知边界：HyperEVM 的 system tx 不带 HL nonce，只能按「金额 + 收款人 + 时间 +
 * 单名额 + 去重」关联。上一笔结束跟踪（≥ 15 分钟没到账）后它的 system tx 才落地、且下一笔同额 ⇒ 下一笔会把它认成自己的。
 * tombstone（记下已结束 Flow 的金额 / 时间）也分不开两条字段完全同形的 transfer，只会把下一笔自己的到账吞掉，
 * 故不做；后果是下一笔提前显示到账（同额的钱确实到了同一地址），下一笔若真丢了需用户对账。
 * 正常 HyperEVM 约 1 s 到账（ADR-0159 决策 6），15 分钟才晚到已是极端情形。这里把边界钉住，行为变了要重新评估。
 */
describe("matchWithdrawalArrival — HyperEVM 结束跟踪后旧笔晚到（已知边界）", () => {
  const ENDED_AT = 900_001;

  function nextFlow(amount: string): WithdrawalFlow {
    const flow = advanceWithdrawalFlow(
      beginWithdrawalFlow({
        amount,
        asset: "USDC",
        targetNetwork: "hyperevm",
        routeId: "hyperevm",
        master: MASTER,
        destination: MASTER,
        maxFeeUsdc: "0",
      }),
      {
        type: "accepted",
        amount,
        signedNonce: String(HYPEREVM.submittedAt + ENDED_AT),
        submittedAt: HYPEREVM.submittedAt + ENDED_AT,
      },
    );
    if (flow === null) throw new Error("unreachable");
    return flow;
  }

  const late = hyperEvmArrival({ time: HYPEREVM.submittedAt + ENDED_AT + 5_000 });

  it("下一笔同额 ⇒ 认领上一笔晚到的 system tx（字段同形，无从区分）", () => {
    expect(matchWithdrawalArrival(nextFlow(HYPEREVM.amount), [late], [])).toMatchObject({
      kind: "arrived",
      arrival: { txHash: HYPEREVM.arrival.txHash },
    });
  });

  it("下一笔金额不同 ⇒ 不认", () => {
    expect(matchWithdrawalArrival(nextFlow("2"), [late], [])).toBeNull();
  });
});
