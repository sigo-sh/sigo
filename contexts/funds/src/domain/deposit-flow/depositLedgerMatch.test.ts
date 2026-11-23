import { describe, expect, it } from "vitest";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import { advanceDepositFlow, beginDepositFlow, type DepositFlow } from "./DepositFlow";
import { matchDepositCredit } from "./depositLedgerMatch";

// 实测样本见 docs/spikes/hl-deposit-ledger-shape/FINDINGS.md（SIGLA-927）。
const ACCOUNT = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const CORE_DEPOSIT_WALLET = "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206";
const LEGACY_TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";
const CCTP_TX = "0x785a8ad18ef09c1400c5cc9df21119922eb5ab165a61e97f14b6a3d88fded0ff";
const CCTP_LEDGER_HASH = "0x6d87531e9e9aef076f01042a7be3950000c26b04399e0dd9114ffe715d9ec8f2";

function creditingFlow(
  routeId: "cctp" | "legacy-bridge",
  txHash: `0x${string}`,
  submittedAt: number,
  amount: string,
  maxFeeUsdc: string,
): DepositFlow {
  const flow = advanceDepositFlow(
    beginDepositFlow({
      amount,
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId,
      origin: "wallet",
      maxFeeUsdc,
      coreSystemAddress: null,
    }),
    { type: "submitted", txHash, submittedAt },
  );
  if (flow === null) throw new Error("unreachable");
  return flow;
}

const context = { account: ACCOUNT, coreDepositWallet: CORE_DEPOSIT_WALLET, consumedHashes: [] };

describe("matchDepositCredit — Legacy：按 Arbitrum tx hash 精确匹配 deposit 条目", () => {
  const flow = creditingFlow("legacy-bridge", LEGACY_TX, 1_790_676_221_168, "5", "0");
  const credited: FundsLedgerEntry = {
    time: 1_790_676_225_382,
    hash: LEGACY_TX,
    delta: { type: "deposit", usdc: "5.0" },
  };

  it("hash 相等（大小写不敏感）⇒ 到账，金额取账本", () => {
    const upper = { ...credited, hash: LEGACY_TX.toUpperCase().replace("0X", "0x") };
    expect(matchDepositCredit(flow, [upper], context)).toEqual({
      ledgerHash: upper.hash.toLowerCase(),
      amount: "5.0",
      time: credited.time,
    });
  });

  it("提交前的旧 deposit（别的 hash）不算", () => {
    const old: FundsLedgerEntry = {
      time: 1_755_000_000_000,
      hash: "0x74820ba9000000000000000000000000000000000000000000000000000e9d6",
      delta: { type: "deposit", usdc: "5.0" },
    };
    expect(matchDepositCredit(flow, [old], context)).toBeNull();
  });

  it("同 hash 但不是 deposit 类型不算", () => {
    const other: FundsLedgerEntry = {
      ...credited,
      delta: {
        type: "send",
        user: ACCOUNT,
        destination: ACCOUNT,
        token: "USDC",
        amount: "5.0",
        nonce: null,
        nativeTokenFee: null,
      },
    };
    expect(matchDepositCredit(flow, [other], context)).toBeNull();
  });
});

describe("matchDepositCredit — CCTP：CoreDepositWallet → 本账户的 USDC send", () => {
  const submittedAt = 1_790_676_226_446;
  const flow = creditingFlow("cctp", CCTP_TX, submittedAt, "6", "0.2");
  const cctpSend: FundsLedgerEntry = {
    time: 1_790_676_247_499,
    hash: CCTP_LEDGER_HASH,
    delta: {
      type: "send",
      user: CORE_DEPOSIT_WALLET.toLowerCase(),
      destination: ACCOUNT,
      token: "USDC",
      amount: "5.8",
      nonce: null,
      nativeTokenFee: null,
    },
  };

  it("实测样本（6 提交、0.2 fee、到账 5.8）⇒ 到账，金额取扣费后账本额", () => {
    expect(matchDepositCredit(flow, [cctpSend], context)).toEqual({
      ledgerHash: CCTP_LEDGER_HASH,
      amount: "5.8",
      time: cctpSend.time,
    });
  });

  it("金额边界：等于提交额、等于提交额 − maxFee 都算", () => {
    for (const amount of ["6", "5.8"]) {
      const entry = { ...cctpSend, delta: { ...cctpSend.delta, amount } };
      expect(matchDepositCredit(flow, [entry], context)?.amount).toBe(amount);
    }
  });

  it("金额不吻合不算：低于提交额 − maxFee，或高于提交额", () => {
    for (const amount of ["5.79", "6.01", "not-a-number"]) {
      const entry = { ...cctpSend, delta: { ...cctpSend.delta, amount } };
      expect(matchDepositCredit(flow, [entry], context)).toBeNull();
    }
  });

  it("提交前的旧 CCTP send 不算（容差 60s 之外）", () => {
    const old = { ...cctpSend, time: submittedAt - 60_001 };
    expect(matchDepositCredit(flow, [old], context)).toBeNull();
    const skewed = { ...cctpSend, time: submittedAt - 60_000 };
    expect(matchDepositCredit(flow, [skewed], context)).not.toBeNull();
  });

  it("来源不是 CoreDepositWallet、目的地不是本账户、token 不是 USDC 都不算", () => {
    const variants = [
      { user: "0x1111111111111111111111111111111111111111" },
      { destination: "0x2222222222222222222222222222222222222222" },
      { token: "HYPE" },
    ];
    for (const patch of variants) {
      const entry = { ...cctpSend, delta: { ...cctpSend.delta, ...patch } };
      expect(matchDepositCredit(flow, [entry], context)).toBeNull();
    }
  });

  it("只有 deposit / 其他类型的 delta 不算（CCTP 不按 deposit 判）", () => {
    const deposit: FundsLedgerEntry = {
      ...cctpSend,
      delta: { type: "deposit", usdc: "5.8" },
    };
    expect(matchDepositCredit(flow, [deposit], context)).toBeNull();
  });

  it("已被上一条 Flow 用过的账本 hash 不复用", () => {
    expect(
      matchDepositCredit(flow, [cctpSend], { ...context, consumedHashes: [CCTP_LEDGER_HASH] }),
    ).toBeNull();
  });

  it("多条候选取最早的一条", () => {
    const later = { ...cctpSend, hash: "0xlater", time: cctpSend.time + 1_000 };
    expect(matchDepositCredit(flow, [later, cctpSend], context)?.ledgerHash).toBe(CCTP_LEDGER_HASH);
  });
});

describe("matchDepositCredit — 非 crediting 的 Flow 不匹配", () => {
  it("signing 阶段恒 null", () => {
    const flow = beginDepositFlow({
      amount: "5",
      asset: "USDC",
      sourceNetwork: "arbitrum",
      routeId: "legacy-bridge",
      origin: "wallet",
      maxFeeUsdc: "0",
      coreSystemAddress: null,
    });
    const entry: FundsLedgerEntry = {
      time: 1,
      hash: LEGACY_TX,
      delta: { type: "deposit", usdc: "5" },
    };
    expect(matchDepositCredit(flow, [entry], context)).toBeNull();
  });
});

// 实测样本见 docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md（ADR-0158）。
describe("matchDepositCredit — HyperEVM：system address → 本账户的 spotTransfer", () => {
  const SYSTEM = "0x2000000000000000000000000000000000000000";
  const HYPEREVM_TX = "0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de";
  const LEDGER_HASH = "0x7d0ae70db4f8e1057e84042ab3ccb2010500fef34ffbffd720d3926073fcbaf0";
  const submittedAt = 1_790_915_126_000;
  const signing = beginDepositFlow({
    amount: "1",
    asset: "USDC",
    sourceNetwork: "hyperevm",
    routeId: "hyperevm",
    origin: "wallet",
    maxFeeUsdc: "0",
    coreSystemAddress: SYSTEM,
  });
  const flow = advanceDepositFlow(signing, {
    type: "submitted",
    txHash: HYPEREVM_TX,
    submittedAt,
  })!;
  const spotTransfer: FundsLedgerEntry = {
    time: 1_790_915_126_065,
    hash: LEDGER_HASH,
    delta: {
      type: "spotTransfer",
      user: SYSTEM,
      destination: ACCOUNT,
      token: "USDC",
      amount: "1.0",
    },
  };

  it("实测样本 ⇒ 到账，金额取账本额", () => {
    expect(matchDepositCredit(flow, [spotTransfer], context)).toEqual({
      ledgerHash: LEDGER_HASH,
      amount: "1.0",
      time: spotTransfer.time,
    });
  });

  it("金额必须严格等于提交额（无手续费）", () => {
    for (const amount of ["0.99", "1.01", "x"]) {
      const entry = { ...spotTransfer, delta: { ...spotTransfer.delta, amount } };
      expect(matchDepositCredit(flow, [entry], context)).toBeNull();
    }
  });

  it("来源不是该资产 system address、目的地不是本账户、token 不符都不算", () => {
    const variants = [
      { user: CORE_DEPOSIT_WALLET.toLowerCase() },
      { destination: "0x2222222222222222222222222222222222222222" },
      { token: "HYPE" },
    ];
    for (const patch of variants) {
      const entry = { ...spotTransfer, delta: { ...spotTransfer.delta, ...patch } };
      expect(matchDepositCredit(flow, [entry], context)).toBeNull();
    }
  });

  it("CCTP 形态的 CoreDepositWallet send 不会被 HyperEVM Flow 误认", () => {
    const send: FundsLedgerEntry = {
      ...spotTransfer,
      delta: {
        type: "send",
        user: CORE_DEPOSIT_WALLET.toLowerCase(),
        destination: ACCOUNT,
        token: "USDC",
        amount: "1.0",
        nonce: null,
        nativeTokenFee: null,
      },
    };
    expect(matchDepositCredit(flow, [send], context)).toBeNull();
  });

  it("时间下限带 60s 容差；已认领的账本 hash 不再复用", () => {
    expect(
      matchDepositCredit(flow, [{ ...spotTransfer, time: submittedAt - 60_001 }], context),
    ).toBeNull();
    expect(
      matchDepositCredit(flow, [spotTransfer], { ...context, consumedHashes: [LEDGER_HASH] }),
    ).toBeNull();
  });
});
