import { describe, expect, it } from "vitest";

import type { OrderSubmissionOutcome } from "../submit/OrderSubmitter";
import { toChaseSubmitResult } from "./chaseSubmitOutcome";

const identity = {
  cloid: "0x00000000000000000000000000000001" as const,
  role: "single" as const,
  index: 0,
};

describe("toChaseSubmitResult", () => {
  it.each([
    {
      orderStatus: "preDispatchRejected",
      reason: "wallet unavailable",
      requestSent: false,
    },
    {
      orderStatus: "rejected",
      reason: "Post only order would have matched",
      requestSent: true,
    },
  ])("保留拒单原因和 requestSent=$requestSent", ({ orderStatus, reason, requestSent }) => {
    const outcome: OrderSubmissionOutcome = {
      status: "rejected",
      reason,
      attempts: [{ ...identity, status: "rejected", orderStatus, reason }],
    };
    expect(toChaseSubmitResult(outcome, "2000")).toEqual({
      status: "rejected",
      reason,
      requestSent,
    });
  });

  it("unknown 原样交给 Runner，不生成替代身份", () => {
    expect(
      toChaseSubmitResult(
        { status: "unknown", attempts: [{ ...identity, status: "unknown" }] },
        "2000",
      ),
    ).toEqual({ status: "unknown", cloid: identity.cloid });
  });

  it("直接成交保留原 cloid、数量和均价", () => {
    const outcome: OrderSubmissionOutcome = {
      status: "accepted",
      acceptance: "all",
      attempts: [
        {
          ...identity,
          status: "accepted",
          orderStatus: "filled",
          filledSize: "0.25",
          averagePrice: "2000.1",
        },
      ],
    };
    expect(toChaseSubmitResult(outcome, "2000")).toEqual({
      status: "filled",
      cloid: identity.cloid,
      size: "0.25",
      averagePrice: "2000.1",
    });
  });
});
