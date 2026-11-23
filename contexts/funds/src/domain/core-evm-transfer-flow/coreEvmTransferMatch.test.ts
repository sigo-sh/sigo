import { describe, expect, it } from "vitest";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import {
  advanceCoreEvmTransferFlow,
  beginCoreEvmTransferFlow,
  type CoreEvmTransferFlow,
  type CoreEvmTransferFlowAsset,
} from "./CoreEvmTransferFlow";
import {
  matchCoreEvmTransferLedgerCredit,
  matchCoreEvmTransferSystemTx,
  type CoreEvmTransferSystemTxRecord,
} from "./coreEvmTransferMatch";

// 样本取自 docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md（testnet 2026-11-03）。
const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const T0 = 1_793_686_853_979;
const PURR: CoreEvmTransferFlowAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  kind: "erc20",
  systemAddress: "0x2000000000000000000000000000000000000001",
  linkedContract: "0xa9056c15938f9aff34cd497c722ce33db0c2fd57",
  evmWeiDecimals: 18,
};

function processing(direction: "coreToEvm" | "evmToCore", amount: string): CoreEvmTransferFlow {
  return advanceCoreEvmTransferFlow(
    beginCoreEvmTransferFlow({ direction, asset: PURR, amount, master: MASTER }),
    {
      type: "submitted",
      evmTxHash: direction === "evmToCore" ? "0xb67b" : null,
      submittedAt: T0,
    },
  )!;
}

const systemTx = (
  patch: Partial<CoreEvmTransferSystemTxRecord> = {},
): CoreEvmTransferSystemTxRecord => ({
  txHash: "0x7bc205f43df9a1d5c7bc0aa1e7f78096c790d13d7681e66bf55d7c1b979597fe",
  from: PURR.systemAddress,
  recipient: MASTER,
  amount: "1",
  time: 1_793_686_855_000,
  check: "clear",
  ...patch,
});

const ledgerCredit = (patch: Partial<FundsLedgerEntry> = {}, token = "PURR"): FundsLedgerEntry => ({
  time: 1_793_686_867_403,
  hash: "0x57385bc606a9a53d58b2042d42c3aa00007373aba1acc40ffb010718c5ad7f27",
  delta: {
    type: "spotTransfer",
    token,
    amount: "0.5",
    user: PURR.systemAddress,
    destination: MASTER,
  },
  ...patch,
});

describe("matchCoreEvmTransferSystemTx", () => {
  it("claims the system tx from the asset's system address to master with the same amount", () => {
    expect(matchCoreEvmTransferSystemTx(processing("coreToEvm", "1.0"), [systemTx()], [])).toEqual({
      kind: "arrived",
      arrival: {
        txHash: systemTx().txHash,
        time: systemTx().time,
        claimKey: systemTx().txHash,
      },
    });
  });

  it("holds the arrival when the re-simulation says the transfer reverts", () => {
    expect(
      matchCoreEvmTransferSystemTx(
        processing("coreToEvm", "1"),
        [systemTx({ check: "reverts" })],
        [],
      )?.kind,
    ).toBe("held");
  });

  it.each([
    ["other system address", { from: "0x2000000000000000000000000000000000000000" }],
    ["other recipient", { recipient: "0xd45981f43427411409e591233ad5f62b356fb3cd" }],
    ["other amount", { amount: "1.00001" }],
    ["before the skew window", { time: T0 - 60_001 }],
  ])("ignores %s", (_label, patch) => {
    expect(
      matchCoreEvmTransferSystemTx(processing("coreToEvm", "1"), [systemTx(patch)], []),
    ).toBeNull();
  });

  it("skips already-claimed system txs and picks the earliest candidate", () => {
    const first = systemTx({ txHash: "0x01", time: T0 + 1_000 });
    const second = systemTx({ txHash: "0x02", time: T0 + 2_000 });
    const flow = processing("coreToEvm", "1");
    expect(matchCoreEvmTransferSystemTx(flow, [second, first], [])?.arrival.txHash).toBe("0x01");
    expect(matchCoreEvmTransferSystemTx(flow, [second, first], ["0x01"])?.arrival.txHash).toBe(
      "0x02",
    );
  });

  it("does not match the other direction", () => {
    expect(matchCoreEvmTransferSystemTx(processing("evmToCore", "1"), [systemTx()], [])).toBeNull();
  });
});

describe("matchCoreEvmTransferLedgerCredit", () => {
  it("claims the spotTransfer from the system address to master", () => {
    expect(
      matchCoreEvmTransferLedgerCredit(processing("evmToCore", "0.5"), [ledgerCredit()], []),
    ).toEqual({
      txHash: ledgerCredit().hash,
      time: ledgerCredit().time,
      claimKey: ledgerCredit().hash,
    });
  });

  it("requires the token's L1 name and an unclaimed hash", () => {
    const flow = processing("evmToCore", "0.5");
    expect(matchCoreEvmTransferLedgerCredit(flow, [ledgerCredit({}, "HYPE")], [])).toBeNull();
    expect(
      matchCoreEvmTransferLedgerCredit(flow, [ledgerCredit()], [ledgerCredit().hash]),
    ).toBeNull();
  });

  it("ignores the outbound send of a Spot→EVM transfer", () => {
    const send: FundsLedgerEntry = {
      time: T0 + 800,
      hash: "0x9a46",
      delta: {
        type: "send",
        user: MASTER,
        destination: PURR.systemAddress,
        token: "PURR",
        amount: "0.5",
        nonce: String(T0),
        nativeTokenFee: "0.00002",
      },
    };
    expect(matchCoreEvmTransferLedgerCredit(processing("evmToCore", "0.5"), [send], [])).toBeNull();
  });
});
