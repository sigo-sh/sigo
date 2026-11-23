// 时长分档（SIGLA-623 G5）——短文案维持旧 2.2s，长文案（拒单原因带 HL 原文）延到 4.5s。
import { describe, expect, it } from "vitest";

import {
  LONG_FEEDBACK_DURATION_MS,
  SHORT_FEEDBACK_DURATION_MS,
  toastDurationForMessage,
} from "./feedbackDuration";

describe("toastDurationForMessage", () => {
  it("短文案维持 2200ms（对齐旧 TradeToastProvider 的 2.2s）", () => {
    expect(toastDurationForMessage("Order canceled")).toBe(SHORT_FEEDBACK_DURATION_MS);
    expect(SHORT_FEEDBACK_DURATION_MS).toBe(2200);
  });

  it("恰好踩阈值仍算短文案（边界=长文案起点）", () => {
    const atThreshold = "x".repeat(60);
    expect(toastDurationForMessage(atThreshold)).toBe(SHORT_FEEDBACK_DURATION_MS);
  });

  it("长文案（拒单原因类）延到 4500ms", () => {
    const long = "x".repeat(61);
    expect(toastDurationForMessage(long)).toBe(LONG_FEEDBACK_DURATION_MS);
    expect(LONG_FEEDBACK_DURATION_MS).toBe(4500);
  });

  it("拒单原因的真实形态（带 HL 原文）走长档", () => {
    expect(
      toastDurationForMessage("Order could not immediately match against any resting orders."),
    ).toBe(LONG_FEEDBACK_DURATION_MS);
  });
});
