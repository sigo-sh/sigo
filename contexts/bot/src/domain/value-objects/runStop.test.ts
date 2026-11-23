import { describe, expect, it } from "vitest";

import { completedRunStop, settleRunStop } from "./runStop";

describe("settleRunStop", () => {
  it.each([
    [{ kind: "completed" } as const, "succeeded", null],
    [{ kind: "aborted" } as const, "cancelled", "cancelled"],
    [{ kind: "model_error", code: "invalid_key" } as const, "failed", "invalid_key"],
    [{ kind: "model_error", code: "out_of_credit" } as const, "failed", "out_of_credit"],
    [{ kind: "model_error", code: "rate_limited" } as const, "failed", "rate_limited"],
    [{ kind: "model_error", code: "model_unavailable" } as const, "failed", "model_error"],
    [{ kind: "model_error", code: "upstream_error" } as const, "failed", "model_error"],
    [{ kind: "interrupted", lastModelError: "rate_limited" } as const, "failed", "rate_limited"],
    [{ kind: "interrupted", lastModelError: null } as const, "failed", "timeout"],
    [{ kind: "tool_budget" } as const, "failed", "tool_budget_exceeded"],
    [{ kind: "allowance_exhausted" } as const, "failed", "allowance_exhausted"],
    [{ kind: "internal" } as const, "failed", "internal"],
  ])("%o → %s / %s", (stop, status, failureReason) => {
    expect(settleRunStop(stop)).toEqual({ status, failureReason });
  });
});

describe("completedRunStop（SIGLA-2086：harness 报完成 ≠ 真作答）", () => {
  const answered = { answered: true, calledTools: false };
  const empty = { answered: false, calledTools: false };
  const toolsOnly = { answered: false, calledTools: true };
  const toolsThenAnswer = { answered: true, calledTools: true };
  it.each([
    ["有文字", answered, null, false, { kind: "completed" }],
    ["调 tool 后作答", toolsThenAnswer, null, false, { kind: "completed" }],
    ["只调 tool 没收尾作答", toolsOnly, null, false, { kind: "completed" }],
    ["回复不明（壳没取到消息）", null, null, false, { kind: "completed" }],
    ["空回复、没调 tool", empty, null, false, { kind: "model_error", code: "upstream_error" }],
    [
      "空回复 + 记过模型错误",
      empty,
      "model_unavailable",
      false,
      { kind: "model_error", code: "model_unavailable" },
    ],
    [
      "只调 tool + 记过模型错误",
      toolsOnly,
      "rate_limited",
      false,
      { kind: "model_error", code: "rate_limited" },
    ],
    ["作答了，之前的模型错误不算", answered, "rate_limited", false, { kind: "completed" }],
    ["预算被拒且没作答", toolsOnly, null, true, { kind: "tool_budget" }],
    [
      "预算被拒且没作答（优先于模型错误）",
      toolsOnly,
      "upstream_error",
      true,
      { kind: "tool_budget" },
    ],
    ["预算被拒、回复不明", null, null, true, { kind: "tool_budget" }],
    ["预算被拒但作答了", toolsThenAnswer, null, true, { kind: "completed" }],
  ] as const)("%s → %o", (_label, reply, lastModelError, budgetRejected, stop) => {
    expect(completedRunStop({ reply, lastModelError, budgetRejected })).toEqual(stop);
  });

  it("空回复落 failed / model_error（不新增失败原因）", () => {
    expect(
      settleRunStop(
        completedRunStop({ reply: empty, lastModelError: null, budgetRejected: false }),
      ),
    ).toEqual({ status: "failed", failureReason: "model_error" });
  });
});
