import { describe, expect, it, vi } from "vitest";

import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import { L1ActionError } from "@sigla/shared-kernel";

import { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import {
  closeOutcomePositions,
  type CloseOutcomePositionsInput,
  type OutcomeClosePlan,
} from "./closeOutcomePositions";
import { outcomePositionWriteTarget } from "./outcomeUnresolvedAttempt";
import type { OutcomeOrderAuthorityReader } from "./recoverOutcomeOrder";

const market = new OutcomeMarket({
  outcomeId: 123,
  name: "BTC target",
  questionName: "Will BTC finish above the target?",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 10,
});

function submitter(submitOrder: ReturnType<typeof vi.fn>): CloseOutcomePositionsInput {
  return {
    submitter: {
      submitOrder,
      signerAddress: vi.fn().mockResolvedValue(null),
      resolveOrderAuthority: vi.fn(),
    } as unknown as CloseOutcomePositionsInput["submitter"],
    isOnline: () => true,
    entry: "all",
  };
}

function plan(outcomeSide: "yes" | "no", size: string, mid: string): OutcomeClosePlan {
  return { market, outcomeSide, size, mid };
}

describe("closeOutcomePositions", () => {
  it("逐笔提交 FrontendMarket sell，并聚合部分失败", async () => {
    const submitOrder = vi
      .fn()
      .mockResolvedValueOnce({ status: "filled" })
      .mockResolvedValueOnce({ status: "error", error: "rejected" })
      .mockRejectedValueOnce(new L1ActionError("rejected", "Rate limited"));

    const result = await closeOutcomePositions(submitter(submitOrder), [
      plan("yes", "8", "0.62"),
      plan("no", "5", "0.38"),
      plan("yes", "1", "0.5"),
    ]);

    expect(result).toMatchObject({
      status: "accepted",
      code: "closeAll.submitted",
      params: { entry: "all", submitted: "1", failed: "2" },
    });
    expect(submitOrder).toHaveBeenNthCalledWith(1, market, {
      side: "sell",
      outcomeSide: "yes",
      size: "8",
      price: "0.5704",
      tif: "FrontendMarket",
    });
  });

  it("任一笔结果不明 → unknown，引导核实而非重试（SIGLA-1517）", async () => {
    const submitOrder = vi
      .fn()
      .mockResolvedValueOnce({ status: "unknown" })
      .mockResolvedValueOnce({ status: "resting" });

    const result = await closeOutcomePositions(submitter(submitOrder), [
      plan("yes", "8", "0.62"),
      plan("no", "5", "0.38"),
    ]);

    expect(result).toMatchObject({ status: "unknown", code: "close.unknown" });
  });

  it("写口抛出传输态不明 → unknown，不当成失败", async () => {
    const submitOrder = vi.fn().mockRejectedValueOnce(new Error("Failed to fetch"));

    await expect(
      closeOutcomePositions(submitter(submitOrder), [plan("yes", "8", "0.62")]),
    ).resolves.toMatchObject({ status: "unknown" });
  });

  it("离线 → notSent，不调写口；无写口 → notSent", async () => {
    const submitOrder = vi.fn();
    await expect(
      closeOutcomePositions({ ...submitter(submitOrder), isOnline: () => false }, [
        plan("yes", "8", "0.62"),
      ]),
    ).resolves.toMatchObject({ status: "notSent", code: "close.offline" });
    await expect(
      closeOutcomePositions({ ...submitter(submitOrder), submitter: undefined }, [
        plan("yes", "8", "0.62"),
      ]),
    ).resolves.toMatchObject({ status: "notSent", code: "close.notSent" });
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("空 plan 不提交", async () => {
    const submitOrder = vi.fn();
    await expect(closeOutcomePositions(submitter(submitOrder), [])).resolves.toMatchObject({
      status: "notSent",
    });
    expect(submitOrder).not.toHaveBeenCalled();
  });
});

/** account 的真账本（身份语义另有自测，ADR-0215）；登记打桩以便断言。 */
function ledgerStub() {
  const ledger = new UnresolvedWriteAttempts(undefined);
  vi.spyOn(ledger, "register");
  return ledger;
}

describe("closeOutcomePositions × 未决写尝试（ADR-0204）", () => {
  const cloid = "0x00000000000000000000000000000001";
  const YES = outcomePositionWriteTarget(market, "yes");
  const NO = outcomePositionWriteTarget(market, "no");

  function tracked(submitOrder: ReturnType<typeof vi.fn>, read: OutcomeOrderAuthorityReader) {
    const ledger = ledgerStub();
    const input: CloseOutcomePositionsInput = {
      ...submitter(submitOrder),
      unresolved: { ledger, readAuthority: read },
    };
    return { ledger, input };
  }

  it("只登记结果不明那一腿的持仓；受理腿不登记", async () => {
    const submitOrder = vi
      .fn()
      .mockResolvedValueOnce({ cloid, status: "unknown" })
      .mockResolvedValueOnce({ cloid, status: "filled" });
    const { ledger, input } = tracked(
      submitOrder,
      vi.fn(() => new Promise<never>(() => undefined)),
    );

    await closeOutcomePositions(input, [plan("yes", "8", "0.62"), plan("no", "5", "0.38")]);

    expect(ledger.isUnresolved(YES)).toBe(true);
    expect(ledger.isUnresolved(NO)).toBe(false);
  });

  it("后台按原 cloid 回读得出结论即解锁，绝不重发", async () => {
    const submitOrder = vi.fn().mockResolvedValue({ cloid, status: "unknown" });
    const read = vi.fn<OutcomeOrderAuthorityReader>().mockResolvedValue({
      status: "existing",
      orderStatus: "filled",
      oid: 1,
    });
    const { ledger, input } = tracked(submitOrder, read);

    await closeOutcomePositions({ ...input, entry: "row" }, [plan("yes", "8", "0.62")]);

    await vi.waitFor(() => expect(ledger.isUnresolved(YES)).toBe(false));
    expect(read).toHaveBeenCalledWith(cloid, expect.any(AbortSignal));
    expect(input.submitter?.resolveOrderAuthority).toHaveBeenCalledWith(cloid, {
      status: "existing",
      orderStatus: "filled",
      oid: 1,
    });
    expect(submitOrder).toHaveBeenCalledOnce();
  });

  it("后台回读仍不明 ⇒ 锁保留", async () => {
    vi.useFakeTimers();
    try {
      const submitOrder = vi.fn().mockResolvedValue({ cloid, status: "unknown" });
      const read = vi.fn<OutcomeOrderAuthorityReader>().mockResolvedValue({ status: "unknown" });
      const { ledger, input } = tracked(submitOrder, read);

      await closeOutcomePositions(input, [plan("yes", "8", "0.62")]);
      await vi.advanceTimersByTimeAsync(6000);

      expect(read).toHaveBeenCalledTimes(3);
      expect(ledger.isUnresolved(YES)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("抛错 ambiguous（无 cloid）⇒ 登记、不回读", async () => {
    const submitOrder = vi.fn().mockRejectedValue(new Error("Failed to fetch"));
    const read = vi.fn<OutcomeOrderAuthorityReader>();
    const { ledger, input } = tracked(submitOrder, read);

    await closeOutcomePositions(input, [plan("no", "5", "0.38")]);

    expect(ledger.isUnresolved(NO)).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });
});
