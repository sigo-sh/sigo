import { ApiRequestError } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import {
  classifyChaseSubmissionFailure,
  isChaseOrderAlreadyTerminalError,
} from "./chaseFailurePolicy";

describe("classifyChaseSubmissionFailure", () => {
  it.each([
    {
      name: "Post-Only 拒单",
      input: {
        status: "rejected" as const,
        reason: "Post only order would have immediately matched",
      },
    },
    {
      name: "HTTP 429",
      input: { status: "rejected" as const, reason: "Request failed with status 429" },
    },
    {
      name: "请求未发出",
      input: { status: "rejected" as const, reason: "wallet unavailable", requestSent: false },
    },
  ])("$name 下一 tick 重试", ({ input }) => {
    expect(classifyChaseSubmissionFailure(input)).toEqual({ kind: "retry" });
  });

  it("其它明确拒单停止并保留原因", () => {
    expect(
      classifyChaseSubmissionFailure({ status: "rejected", reason: "Insufficient margin" }),
    ).toEqual({ kind: "stop", reason: "Insufficient margin" });
  });

  it("结果未知等待既有 reconcile，不盲重", () => {
    expect(classifyChaseSubmissionFailure({ status: "unknown" })).toEqual({ kind: "wait" });
  });
});

describe("isChaseOrderAlreadyTerminalError", () => {
  it.each([
    "Order does not exist",
    "Order not found",
    "Order was never placed, already canceled, or filled",
    "Order already filled",
  ])("把已不存在的撤单目标视为正常终态：%s", (reason) => {
    expect(isChaseOrderAlreadyTerminalError(new Error(reason))).toBe(true);
  });

  it("不把钱包不存在等其它拒单误判成订单终态", () => {
    expect(isChaseOrderAlreadyTerminalError("User or API Wallet does not exist")).toBe(false);
  });

  it("容忍 SDK bulk-error 的 `<type> <i>: ` 前缀（SIGLA-1316：裸串判据曾经恒假）", () => {
    expect(
      isChaseOrderAlreadyTerminalError(
        new Error("cancel 0: Order was never placed, already canceled, or filled. asset=5"),
      ),
    ).toBe(true);
  });

  it("前缀串不因误剥而放过真拒单", () => {
    expect(
      isChaseOrderAlreadyTerminalError(new Error("cancel 0: Insufficient margin to cancel")),
    ).toBe(false);
  });

  it("SDK 真实 ApiRequestError 形状（statuses[i].error 原句无前缀）视为终态", () => {
    const error = new ApiRequestError(
      {
        status: "ok",
        response: {
          type: "cancel",
          data: {
            statuses: [{ error: "Order was never placed, already canceled, or filled. asset=5" }],
          },
        },
      },
      "cancel 0: Order was never placed, already canceled, or filled. asset=5",
    );
    expect(isChaseOrderAlreadyTerminalError(error)).toBe(true);
  });

  it("ApiRequestError 的其它腿拒单不误判成终态", () => {
    const error = new ApiRequestError(
      {
        status: "ok",
        response: {
          type: "cancel",
          data: { statuses: [{ error: "Insufficient margin to cancel" }] },
        },
      },
      "cancel 0: Insufficient margin to cancel",
    );
    expect(isChaseOrderAlreadyTerminalError(error)).toBe(false);
  });
});
