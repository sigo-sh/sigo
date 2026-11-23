import { describe, expect, it } from "vitest";

import { webhookRunOutcomeOf, type WebhookRunLedger } from "./webhookRunOutcome";

const BASE: WebhookRunLedger = {
  runStatus: "succeeded",
  approvals: [],
  venueWriteCalls: 0,
};
const auto = (status: "executed" | "failed" | "approved", result: unknown = null) =>
  ({ kind: "venue_write", decidedBy: "policy", status, result }) as const;

describe("webhookRunOutcomeOf（ADR-0305 §8，SIGLA-2446）", () => {
  it("没写：成功 = done，失败 = failed，被停 = done", () => {
    expect(webhookRunOutcomeOf(BASE)).toBe("done");
    expect(webhookRunOutcomeOf({ ...BASE, runStatus: "failed" })).toBe("failed");
    expect(webhookRunOutcomeOf({ ...BASE, runStatus: "cancelled" })).toBe("done");
  });
  it("策略放行且执行成功 = executed；停在执行中 / 结案为提交结果不明（可能已上链）也算 executed", () => {
    expect(webhookRunOutcomeOf({ ...BASE, approvals: [auto("executed")] })).toBe("executed");
    expect(webhookRunOutcomeOf({ ...BASE, approvals: [auto("approved")] })).toBe("executed");
    expect(
      webhookRunOutcomeOf({
        ...BASE,
        approvals: [auto("failed", { ok: false, error: "submission_unresolved" })],
      }),
    ).toBe("executed");
  });
  it("动钱优先于 Run 状态：Run 失败但已下出去 = executed", () => {
    expect(
      webhookRunOutcomeOf({ ...BASE, runStatus: "failed", approvals: [auto("executed")] }),
    ).toBe("executed");
  });
  it("尝试过写但一笔没出去 = not_executed：执行失败 / 被闸硬拒（只有调用记录）", () => {
    expect(
      webhookRunOutcomeOf({
        ...BASE,
        approvals: [auto("failed", { ok: false, error: "rejected" })],
      }),
    ).toBe("not_executed");
    expect(webhookRunOutcomeOf({ ...BASE, venueWriteCalls: 1, runStatus: "failed" })).toBe(
      "not_executed",
    );
  });
  it("一笔执行成功、一笔失败 = executed", () => {
    expect(webhookRunOutcomeOf({ ...BASE, approvals: [auto("failed"), auto("executed")] })).toBe(
      "executed",
    );
  });
  it("建过要人审的卡（任一种）= approval，不论账本", () => {
    for (const decidedBy of [null, "mobile"] as const) {
      expect(
        webhookRunOutcomeOf({
          ...BASE,
          approvals: [
            auto("executed"),
            { kind: "external_write", decidedBy, status: "pending", result: null },
          ],
        }),
      ).toBe("approval");
    }
  });
});
