import { describe, expect, it, vi } from "vitest";

import { WithdrawWriteError } from "../domain/withdraw/WithdrawError";
import {
  createCoreEvmTransferRunner,
  type CoreEvmTransferRunnerPorts,
} from "./CoreEvmTransferRunner";

function ports(patch: Partial<CoreEvmTransferRunnerPorts> = {}) {
  const flow = { begin: vi.fn(), submitted: vi.fn(), abandoned: vi.fn() };
  const value: CoreEvmTransferRunnerPorts = {
    submitCoreToEvm: vi.fn(() => Promise.resolve()),
    submitEvmToCore: vi.fn(() => Promise.resolve("0xbeef" as const)),
    flow,
    ...patch,
  };
  return { ports: value, flow };
}

describe("CoreEvmTransferRunner", () => {
  it("Spot→EVM: opens the flow, submits, then hands over to arrival tracking", async () => {
    const { ports: p, flow } = ports({ readCoreToEvmGate: () => Promise.resolve(null) });
    expect(await createCoreEvmTransferRunner(p).run("coreToEvm")).toEqual({ status: "submitted" });
    expect(flow.begin).toHaveBeenCalledOnce();
    expect(flow.submitted).toHaveBeenCalledWith(null);
    expect(flow.abandoned).not.toHaveBeenCalled();
  });

  it("EVM→Spot: records the user tx hash on the flow", async () => {
    const { ports: p, flow } = ports();
    await createCoreEvmTransferRunner(p).run("evmToCore");
    expect(flow.submitted).toHaveBeenCalledWith("0xbeef");
  });

  it("stops before signing when the gate is closed or unreadable", async () => {
    const closed = ports({ readCoreToEvmGate: () => Promise.resolve("linkedTransferReverts") });
    expect(await createCoreEvmTransferRunner(closed.ports).run("coreToEvm")).toEqual({
      status: "failed",
      reason: "gateBlocked",
      block: "linkedTransferReverts",
    });
    // 名额先占后放：闸挡下即撤销 Flow。
    expect(closed.flow.begin).toHaveBeenCalledOnce();
    expect(closed.flow.abandoned).toHaveBeenCalledOnce();
    expect(closed.ports.submitCoreToEvm).not.toHaveBeenCalled();

    const error = new Error("rpc down");
    const unreadable = ports({ readCoreToEvmGate: () => Promise.reject(error) });
    expect(await createCoreEvmTransferRunner(unreadable.ports).run("coreToEvm")).toEqual({
      status: "failed",
      reason: "gateBlocked",
      block: "unreadable",
      error,
    });
  });

  it("does not read the Spot→EVM gate for EVM→Spot", async () => {
    const readCoreToEvmGate = vi.fn(() => Promise.resolve("usdcPaused" as const));
    const { ports: p } = ports({ readCoreToEvmGate });
    expect(await createCoreEvmTransferRunner(p).run("evmToCore")).toEqual({ status: "submitted" });
    expect(readCoreToEvmGate).not.toHaveBeenCalled();
  });

  it.each(["preDispatch", "rejected"] as const)(
    "abandons the flow when HL says %s (nothing sent)",
    async (kind) => {
      const error = new WithdrawWriteError(kind, "nope");
      const { ports: p, flow } = ports({ submitCoreToEvm: () => Promise.reject(error) });
      expect(await createCoreEvmTransferRunner(p).run("coreToEvm")).toEqual({
        status: "failed",
        reason: "submissionFailed",
        error,
      });
      expect(flow.abandoned).toHaveBeenCalledOnce();
    },
  );

  it("keeps tracking an ambiguous Spot→EVM submission", async () => {
    const { ports: p, flow } = ports({
      submitCoreToEvm: () => Promise.reject(new WithdrawWriteError("ambiguous", "timeout")),
    });
    expect(await createCoreEvmTransferRunner(p).run("coreToEvm")).toEqual({ status: "submitted" });
    expect(flow.submitted).toHaveBeenCalledWith(null);
  });

  it("abandons when the EVM wallet rejects", async () => {
    const { ports: p, flow } = ports({
      submitEvmToCore: () => Promise.reject(new Error("User rejected")),
    });
    expect((await createCoreEvmTransferRunner(p).run("evmToCore")).status).toBe("failed");
    expect(flow.abandoned).toHaveBeenCalledOnce();
  });

  it("rejects a second run while the first is pending", async () => {
    let release!: () => void;
    const { ports: p } = ports({
      submitCoreToEvm: () => new Promise<void>((resolve) => (release = resolve)),
    });
    const runner = createCoreEvmTransferRunner(p);
    const first = runner.run("coreToEvm");
    expect(await runner.run("coreToEvm")).toEqual({
      status: "failed",
      reason: "duplicateSubmission",
    });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    expect(await first).toEqual({ status: "submitted" });
  });
});
