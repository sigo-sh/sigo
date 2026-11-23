import { describe, expect, it } from "vitest";

import {
  advanceCoreEvmTransferFlow,
  beginCoreEvmTransferFlow,
  CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS,
  CORE_EVM_TRANSFER_SLOW_AFTER_MS,
  coreEvmTransferFlowCanEndTracking,
  coreEvmTransferFlowNextChangeAt,
  coreEvmTransferFlowPhase,
  type CoreEvmTransferFlow,
  type CoreEvmTransferFlowAsset,
  type CoreEvmTransferFlowIntent,
} from "./CoreEvmTransferFlow";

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
const intent = (direction: CoreEvmTransferFlowIntent["direction"]): CoreEvmTransferFlowIntent => ({
  direction,
  asset: PURR,
  amount: "1",
  master: "0x7FEA6971Eb1663623690Edbb779a05DD9440d824",
});
const arrival = { txHash: "0xabc", time: T0 + 1_000, claimKey: "0xabc" };

function submitted(direction: CoreEvmTransferFlowIntent["direction"]): CoreEvmTransferFlow {
  const flow = advanceCoreEvmTransferFlow(beginCoreEvmTransferFlow(intent(direction)), {
    type: "submitted",
    evmTxHash: direction === "evmToCore" ? "0xbeef" : null,
    submittedAt: T0,
  });
  if (flow === null) throw new Error("unreachable");
  return flow;
}

describe("CoreEvmTransferFlow", () => {
  it("begins in signing with a lower-cased master and no time anchor yet", () => {
    const flow = beginCoreEvmTransferFlow(intent("coreToEvm"));
    expect(flow).toMatchObject({
      stage: "signing",
      master: "0x7fea6971eb1663623690edbb779a05dd9440d824",
    });
    expect(flow).not.toHaveProperty("submittedAt");
    expect(coreEvmTransferFlowPhase(flow, T0)).toBe("signing");
  });

  it("drops the flow when nothing was sent", () => {
    expect(
      advanceCoreEvmTransferFlow(beginCoreEvmTransferFlow(intent("coreToEvm")), {
        type: "abandoned",
      }),
    ).toBeNull();
  });

  it("Spot→EVM goes straight to waiting for the system tx, anchored at the send time", () => {
    // 锚点是发出那一刻，不是开 Flow（签名前）那一刻：签名 + 生物识别可能拖上一两分钟。
    expect(submitted("coreToEvm")).toMatchObject({
      stage: "processing",
      submittedAt: T0,
      evmTxHash: null,
      evmTxStatus: "success",
      heldArrival: null,
    });
  });

  it("EVM→Spot waits for its receipt and fails for good on revert", () => {
    const flow = submitted("evmToCore");
    expect(flow).toMatchObject({ evmTxHash: "0xbeef", evmTxStatus: "pending" });
    const failed = advanceCoreEvmTransferFlow(flow, { type: "evmTxConfirmed", status: "reverted" });
    expect(failed).toMatchObject({ stage: "failed", reason: "evmReverted", evmTxHash: "0xbeef" });
    const ok = advanceCoreEvmTransferFlow(flow, { type: "evmTxConfirmed", status: "success" });
    expect(ok).toMatchObject({ stage: "processing", evmTxStatus: "success" });
  });

  it("arrives, and only the user can close a conclusion", () => {
    const arrived = advanceCoreEvmTransferFlow(submitted("coreToEvm"), {
      type: "arrived",
      arrival,
    });
    expect(arrived).toMatchObject({ stage: "arrived", arrival });
    expect(advanceCoreEvmTransferFlow(arrived!, { type: "finished" })).toBeNull();
    // 还在等的 Flow 不能被「完成」掉。
    const waiting = submitted("coreToEvm");
    expect(advanceCoreEvmTransferFlow(waiting, { type: "finished" })).toBe(waiting);
  });

  it("holds a matched system tx whose re-simulation reverts as unverified", () => {
    const held = advanceCoreEvmTransferFlow(submitted("coreToEvm"), {
      type: "arrivalHeld",
      arrival,
    });
    expect(held).toMatchObject({ stage: "processing", heldArrival: arrival });
    expect(coreEvmTransferFlowPhase(held!, T0 + 10 * CORE_EVM_TRANSFER_SLOW_AFTER_MS)).toBe(
      "unverified",
    );
    // 结论已定：不再接受到账、不再派生时钟变化，用户确认即结束。
    expect(advanceCoreEvmTransferFlow(held!, { type: "arrived", arrival })).toBe(held);
    expect(coreEvmTransferFlowNextChangeAt(held!, T0)).toBeNull();
    expect(advanceCoreEvmTransferFlow(held!, { type: "finished" })).toBeNull();
  });

  it("derives slow and end-tracking from time only", () => {
    const flow = submitted("coreToEvm");
    expect(coreEvmTransferFlowPhase(flow, T0 + CORE_EVM_TRANSFER_SLOW_AFTER_MS - 1)).toBe(
      "processing",
    );
    expect(coreEvmTransferFlowPhase(flow, T0 + CORE_EVM_TRANSFER_SLOW_AFTER_MS)).toBe("slow");
    expect(coreEvmTransferFlowNextChangeAt(flow, T0)).toBe(T0 + CORE_EVM_TRANSFER_SLOW_AFTER_MS);
    expect(coreEvmTransferFlowNextChangeAt(flow, T0 + CORE_EVM_TRANSFER_SLOW_AFTER_MS)).toBe(
      T0 + CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS,
    );

    const early = T0 + CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS - 1;
    expect(coreEvmTransferFlowCanEndTracking(flow, early)).toBe(false);
    expect(advanceCoreEvmTransferFlow(flow, { type: "trackingEnded", nowMs: early })).toBe(flow);
    const late = T0 + CORE_EVM_TRANSFER_END_TRACKING_AFTER_MS;
    expect(advanceCoreEvmTransferFlow(flow, { type: "trackingEnded", nowMs: late })).toBeNull();
  });
});
