import { describe, expect, it } from "vitest";

import {
  isUnitOperationTerminal,
  trackableUnitOperation,
  unitOperationPhase,
  type UnitOperationRecord,
} from "./UnitOperation";

function operation(overrides: Partial<UnitOperationRecord> = {}): UnitOperationRecord {
  return {
    operationId: "op-1",
    state: "sourceTxDiscovered",
    asset: "BTC",
    sourceChain: "bitcoin",
    destinationChain: "hyperliquid",
    sourceAmount: "0.0005",
    destinationFeeAmount: "0.00002",
    sourceTxHash: "hash-1",
    destinationTxHash: "",
    opCreatedAt: "2026-09-01T00:00:00Z",
    ...overrides,
  };
}

describe("unitOperationPhase", () => {
  it.each([
    ["sourceTxDiscovered", "discovered"],
    ["waitForSrcTxFinalization", "in-progress"],
    ["buildingDstTx", "in-progress"],
    ["signTx", "in-progress"],
    ["broadcastTx", "in-progress"],
    ["waitForDstTxFinalization", "in-progress"],
    ["readyForWithdrawQueue", "queued"],
    ["queuedForWithdraw", "queued"],
    ["done", "completed"],
    ["failure", "failed"],
  ] as const)("%s → %s", (state, phase) => {
    expect(unitOperationPhase(state)).toBe(phase);
  });

  it("未知 state 落 unknown 且不是终态——上游加状态时不许被读成已完成", () => {
    expect(unitOperationPhase("someBrandNewState")).toBe("unknown");
    expect(isUnitOperationTerminal("unknown")).toBe(false);
  });

  it("只有 done / failure 是终态", () => {
    expect(isUnitOperationTerminal("completed")).toBe(true);
    expect(isUnitOperationTerminal("failed")).toBe(true);
    expect(isUnitOperationTerminal("queued")).toBe(false);
  });
});

describe("trackableUnitOperation", () => {
  const filter = { asset: "BTC", destinationChain: "hyperliquid" };

  it("优先追未到终态的那一笔（而不是最新的已完成笔）", () => {
    const pending = operation({
      operationId: "op-pending",
      state: "broadcastTx",
      opCreatedAt: "2026-09-01T00:00:00Z",
    });
    const done = operation({
      operationId: "op-done",
      state: "done",
      opCreatedAt: "2026-09-02T00:00:00Z",
    });

    expect(trackableUnitOperation([done, pending], filter)?.operationId).toBe("op-pending");
  });

  it("全终态时取最新一条", () => {
    const older = operation({
      operationId: "old",
      state: "done",
      opCreatedAt: "2026-08-01T00:00:00Z",
    });
    const newer = operation({
      operationId: "new",
      state: "failure",
      opCreatedAt: "2026-09-01T00:00:00Z",
    });

    expect(trackableUnitOperation([older, newer], filter)?.operationId).toBe("new");
  });

  it("资产大小写不敏感，但目的链必须逐字相符——不同链的 operation 不串", () => {
    const matching = operation({ operationId: "match", asset: "btc" });
    const otherChain = operation({ operationId: "other", destinationChain: "bitcoin" });

    expect(trackableUnitOperation([otherChain, matching], filter)?.operationId).toBe("match");
    expect(trackableUnitOperation([otherChain], filter)).toBeNull();
  });

  it("无匹配返回 null", () => {
    expect(trackableUnitOperation([], filter)).toBeNull();
  });

  it("金额字段原样保留为字符串，不落 number", () => {
    const tracked = trackableUnitOperation([operation({ sourceAmount: "0.00030000001" })], filter);

    expect(tracked?.sourceAmount).toBe("0.00030000001");
  });
});
