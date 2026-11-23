// bot.approval.settle（SIG-60）：成功 / 系统失败 / 用户侧三类答卡结局的 span 状态与 tag。
import { afterEach, describe, expect, it } from "vitest";

import { recordCriticalSpans } from "@sigla/observability/testing";

import type { Approval } from "../../domain/entities/approval";
import type { AnswerApprovalResult } from "./ApprovalService";
import { traceApprovalSettle } from "./approvalSpan";

function settled(status: Approval["status"], result: unknown = null): AnswerApprovalResult {
  return { ok: true, approval: { status, result } as unknown as Approval };
}

let recorder: ReturnType<typeof recordCriticalSpans> | undefined;
afterEach(() => recorder?.uninstall());

async function spanOf(run: () => Promise<AnswerApprovalResult>) {
  recorder = recordCriticalSpans();
  await traceApprovalSettle(run).catch(() => undefined);
  const span = recorder.spans[0];
  recorder.uninstall();
  return span && { name: span.name, status: span.status, attributes: span.attributes };
}

describe("traceApprovalSettle", () => {
  it("批准并执行成功：ok", async () => {
    expect(await spanOf(async () => settled("executed", { ok: true }))).toEqual({
      name: "bot.approval.settle",
      status: 1,
      attributes: {},
    });
  });

  it.each([
    ["拒绝", async () => settled("denied"), "user_rejected"],
    ["已过期 / 已答", async () => ({ ok: false, error: "not_pending" }) as const, "expired"],
    [
      "非手机端批准只限手机的动作",
      async () => ({ ok: false, error: "phone_required" }) as const,
      "abandoned",
    ],
    [
      "执行器报告业务失败（HL 拒单）",
      async () => settled("failed", { ok: false, error: "rejected" }),
      "hl_reject",
    ],
  ])("用户侧 · %s：不算失败", async (_label, run, outcome) => {
    expect(await spanOf(run as () => Promise<AnswerApprovalResult>)).toMatchObject({
      status: 1,
      attributes: { outcome },
    });
  });

  it.each([
    [
      "执行器内部异常",
      async () => settled("failed", { ok: false, error: "internal", message: "x" }),
    ],
    [
      "执行被打断",
      async () => settled("failed", { ok: false, error: "interrupted", message: "x" }),
    ],
    ["答卡路径抛错", () => Promise.reject(new Error("sqlite busy"))],
  ])("系统失败 · %s：internal_error + failure_kind=internal", async (_label, run) => {
    expect(await spanOf(run as () => Promise<AnswerApprovalResult>)).toMatchObject({
      status: 2,
      attributes: { failure_kind: "internal" },
    });
  });
});
