import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WriteBlockReason, WriteRunOutcome } from "@sigla/account";

import { runWithWriteFeedback, type WriteFeedbackCopy } from "./writeFeedback";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));

const copy: WriteFeedbackCopy = {
  loading: "Canceling",
  success: "Canceled order",
  error: (error) => (error instanceof Error ? error.message : "fallback"),
};

const GATE_REASON: WriteBlockReason<string> = { kind: "gate", gate: "NeedsEnableTrading" };
const GATE_BLOCKED: WriteRunOutcome<void, string> = { ran: false, reason: GATE_REASON };

function action(input: {
  readonly run: () => Promise<WriteRunOutcome<void, string>>;
  readonly disabled?: boolean;
  readonly reason?: WriteBlockReason<string>;
}) {
  return {
    disabled: input.disabled ?? false,
    run: vi.fn(input.run),
    ...(input.reason ? { reason: input.reason } : {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runWithWriteFeedback", () => {
  it("ran:true → loading 原地落 success，原样返回 outcome", async () => {
    const outcome = await runWithWriteFeedback(
      action({ run: async () => ({ ran: true, result: undefined }) }),
      copy,
    );

    expect(outcome).toEqual({ ran: true, result: undefined });
    expect(toastMock.loading).toHaveBeenCalledWith("Canceling");
    expect(toastMock.success).toHaveBeenCalledWith("Canceled order", { id: "toast-id" });
    expect(toastMock.dismiss).not.toHaveBeenCalled();
  });

  it("快照就绪但 run() 时门已失效（ran:false）→ 撤掉 loading，不报成功也不报失败", async () => {
    const outcome = await runWithWriteFeedback(action({ run: async () => GATE_BLOCKED }), copy);

    expect(outcome).toEqual(GATE_BLOCKED);
    expect(toastMock.dismiss).toHaveBeenCalledWith("toast-id");
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it.each([
    ["带 reason（门没开）", { reason: GATE_REASON }],
    ["disabled（in-flight / 无目标）", { disabled: true }],
  ])("快照已表明跑不起来：%s → 只调 run() 交给门 UI，不起任何 toast", async (_, snapshot) => {
    const blocked = action({ run: async () => GATE_BLOCKED, ...snapshot });

    const outcome = await runWithWriteFeedback(blocked, copy);

    expect(blocked.run).toHaveBeenCalledOnce();
    expect(outcome).toEqual(GATE_BLOCKED);
    expect(toastMock.loading).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.dismiss).not.toHaveBeenCalled();
  });

  it("run() 抛错 → loading 原地落 error 文案，返回 undefined", async () => {
    const outcome = await runWithWriteFeedback(
      action({ run: () => Promise.reject(new Error("Order was never placed")) }),
      copy,
    );

    expect(outcome).toBeUndefined();
    expect(toastMock.error).toHaveBeenCalledWith("Order was never placed", { id: "toast-id" });
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it.each([
    ["success", "Modified order"],
    ["warning", "We couldn't confirm this modification."],
    ["error", "Order rejected"],
  ] as const)("success 给函数 → 按 run() 结果原地落 %s tone", async (tone, message) => {
    await runWithWriteFeedback(action({ run: async () => ({ ran: true, result: undefined }) }), {
      ...copy,
      success: () => ({ tone, message }),
    });

    expect(toastMock[tone]).toHaveBeenCalledWith(message, { id: "toast-id" });
    expect(toastMock.dismiss).not.toHaveBeenCalled();
  });

  it("不给 loading → 不起 loading toast，只在落地时出一条", async () => {
    const { loading: _loading, ...noLoading } = copy;

    await runWithWriteFeedback(
      action({ run: async () => ({ ran: true, result: undefined }) }),
      noLoading,
    );
    await runWithWriteFeedback(action({ run: async () => GATE_BLOCKED }), noLoading);

    expect(toastMock.loading).not.toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledOnce();
    expect(toastMock.success).toHaveBeenCalledWith("Canceled order", undefined);
    expect(toastMock.dismiss).not.toHaveBeenCalled();
  });
});
