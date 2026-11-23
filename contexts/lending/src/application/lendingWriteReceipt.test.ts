/**
 * Earn borrowLend 写回执（ADR-0311）：四操作 × {受理, 回读失败, 拒, unknown, 离线, 未就绪, preDispatch,
 * 授权 effect} 表驱动；另以 `submitLendingWriteForReceipt` 跑通 `runTrackedWrite` + 写口的抛错三分
 * （真 SDK 错误类型）与「请求发出过才回读」时序。
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { WriteSettlement } from "@sigla/account";
import { asAddress, L1ActionError } from "@sigla/shared-kernel";

import {
  classifyLendingWriteReceipt,
  submitLendingWriteForReceipt,
  withAuthoritativeRefresh,
  type LendingFeedbackCode,
  type LendingWriteCommand,
  type LendingWriteReceipt,
  type LendingWriteSubmission,
} from "./lendingWriteReceipt";

const agent = asAddress("0x2222222222222222222222222222222222222222");
const other = asAddress("0x3333333333333333333333333333333333333333");
const BUILDER_REJECT = "Builder fee has not been approved.";
const AGENT_MISSING = `User or API Wallet ${agent} does not exist.`;
const HL_REJECT = "Borrow/Lend error: Insufficient collateral for operation";

const COMMANDS: ReadonlyArray<{
  readonly command: LendingWriteCommand;
  readonly accepted: LendingFeedbackCode;
  readonly params: Readonly<Record<string, string>>;
}> = [
  {
    command: {
      operation: "supply",
      token: 0,
      asset: "USDC",
      intent: { kind: "exact", amount: "12.5" },
    },
    accepted: "lending.supplied",
    params: { operation: "supply", token: "USDC", amount: "12.5" },
  },
  {
    command: { operation: "withdraw", token: 0, asset: "USDC", intent: { kind: "full" } },
    accepted: "lending.withdrawn",
    params: { operation: "withdraw", token: "USDC" },
  },
  {
    command: {
      operation: "borrow",
      token: 0,
      asset: "USDC",
      intent: { kind: "partial", amount: "3" },
    },
    accepted: "lending.borrowed",
    params: { operation: "borrow", token: "USDC", amount: "3" },
  },
  {
    command: { operation: "repay", token: 0, asset: "USDC", intent: { kind: "max" } },
    accepted: "lending.repaid",
    params: { operation: "repay", token: "USDC" },
  },
];

const failed = (
  failure: "preDispatch" | "rejected" | "ambiguous",
  message: string,
  signedBy: typeof agent | null = agent,
): WriteSettlement<void> => ({ kind: "failed", failure, message, signedBy });

type Expected = Pick<LendingWriteReceipt, "status" | "finality" | "tone" | "code" | "params"> &
  Partial<Pick<LendingWriteReceipt, "effect">>;

/** 每个操作都跑一遍的 status × 情况表（受理 code / params 由操作给）。 */
function casesFor(
  accepted: LendingFeedbackCode,
  params: Readonly<Record<string, string>>,
): ReadonlyArray<{
  readonly name: string;
  readonly settlement: WriteSettlement<void>;
  readonly refresh?: "refreshed" | "failed";
  readonly expected: Expected;
}> {
  return [
    {
      name: `受理 ⇒ accepted / ${accepted} / filled`,
      settlement: { kind: "outcome", outcome: undefined, signedBy: agent },
      expected: { status: "accepted", finality: "filled", tone: "success", code: accepted, params },
    },
    {
      name: "受理但权威回读失败 ⇒ accepted / lending.refreshFailed / warning",
      settlement: { kind: "outcome", outcome: undefined, signedBy: agent },
      refresh: "failed",
      expected: {
        status: "accepted",
        finality: "filled",
        tone: "warning",
        code: "lending.refreshFailed",
        params,
      },
    },
    {
      name: "HL 拒 ⇒ rejected / lending.rejected，原文进 params.error、归类进 params.rejectReason",
      settlement: failed("rejected", HL_REJECT),
      expected: {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "lending.rejected",
        params: { ...params, rejectReason: "insufficientCollateral", error: HL_REJECT },
      },
    },
    {
      name: "builder 授权被撤销 ⇒ builder.unapproved + refreshAuthorization",
      settlement: failed("rejected", BUILDER_REJECT),
      expected: {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "builder.unapproved",
        params: { ...params, rejectReason: "other", error: BUILDER_REJECT },
        effect: { kind: "refreshAuthorization" },
      },
    },
    {
      name: "本次签名 agent 失效 ⇒ agent.invalid + invalidateAgent",
      settlement: failed("rejected", AGENT_MISSING),
      expected: {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "agent.invalid",
        params: { ...params, rejectReason: "other", error: AGENT_MISSING },
        effect: { kind: "invalidateAgent", agentAddress: agent },
      },
    },
    {
      name: "失效的不是本次签名者 ⇒ 普通拒单，不出 effect",
      settlement: failed("rejected", AGENT_MISSING, other),
      expected: {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "lending.rejected",
        params: { ...params, rejectReason: "other", error: AGENT_MISSING },
      },
    },
    {
      name: "签名者未知 ⇒ 不产出 agent 失效判定",
      settlement: failed("rejected", AGENT_MISSING, null),
      expected: {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "lending.rejected",
        params: { ...params, rejectReason: "other", error: AGENT_MISSING },
      },
    },
    {
      name: "结果不明 ⇒ unknown / lending.unconfirmed（回读失败也不改结论）",
      settlement: failed("ambiguous", "Failed to fetch"),
      refresh: "failed",
      expected: {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "lending.unconfirmed",
        params,
      },
    },
    {
      name: "离线 ⇒ notSent / submission.offline",
      settlement: { kind: "offline" },
      expected: {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.offline",
        params,
      },
    },
    {
      name: "写口未就绪 ⇒ notSent / submission.notSent",
      settlement: { kind: "unavailable" },
      expected: {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.notSent",
        params,
      },
    },
    {
      name: "签名 / 本地校验失败 ⇒ notSent / submission.notSent，原因进 params.error",
      settlement: failed("preDispatch", "signing failed"),
      expected: {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.notSent",
        params: { ...params, error: "signing failed" },
      },
    },
  ];
}

describe.each(COMMANDS)("classifyLendingWriteReceipt · $command.operation", (row) => {
  it.each(casesFor(row.accepted, row.params))("$name", ({ settlement, refresh, expected }) => {
    const receipt = withAuthoritativeRefresh(
      classifyLendingWriteReceipt(settlement, row.command),
      refresh ?? "refreshed",
    );
    expect(receipt).toEqual(expected);
  });
});

const supply = COMMANDS[0]!.command;

function submission(borrowLend: LendingWriteSubmission["borrowLend"]): LendingWriteSubmission {
  return { borrowLend, signerAddress: () => Promise.resolve(agent) };
}

describe("submitLendingWriteForReceipt", () => {
  it("受理后在提交路径里 await 权威回读，回读失败 ⇒ lending.refreshFailed", async () => {
    const borrowLend = vi.fn(() => Promise.resolve());
    const refresh = vi.fn(() => Promise.resolve(false));

    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => true,
      submission: submission(borrowLend),
      refreshAuthoritativeState: refresh,
    });

    expect(borrowLend).toHaveBeenCalledWith(supply);
    expect(refresh).toHaveBeenCalledOnce();
    expect(receipt.code).toBe("lending.refreshFailed");
  });

  it("结果不明也回读（可能已生效），回执仍是 unconfirmed", async () => {
    const refresh = vi.fn(() => Promise.resolve(true));
    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => true,
      submission: submission(() => Promise.reject(new Error("Failed to fetch"))),
      refreshAuthoritativeState: refresh,
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(receipt).toMatchObject({ status: "unknown", code: "lending.unconfirmed" });
  });

  it("离线不调写口、不回读", async () => {
    const borrowLend = vi.fn(() => Promise.resolve());
    const refresh = vi.fn(() => Promise.resolve(true));
    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => false,
      submission: submission(borrowLend),
      refreshAuthoritativeState: refresh,
    });
    expect(borrowLend).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.offline" });
  });

  it("写口缺席（signer 未就绪）⇒ notSent，不回读", async () => {
    const refresh = vi.fn(() => Promise.resolve(true));
    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => true,
      submission: undefined,
      refreshAuthoritativeState: refresh,
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
  });

  it.each([
    {
      name: "写口转抛的 HL 拒单 L1ActionError(rejected) ⇒ rejected，不回读",
      error: new L1ActionError("rejected", HL_REJECT),
      expected: { status: "rejected", code: "lending.rejected" },
    },
    {
      name: "裸 ApiRequestError ⇒ rejected",
      error: new ApiRequestError({ status: "err", response: HL_REJECT }, HL_REJECT),
      expected: { status: "rejected", code: "lending.rejected" },
    },
    {
      name: "HTTP 429 ⇒ rejected",
      error: new HttpRequestError({ response: new Response(null, { status: 429 }) }),
      expected: { status: "rejected", code: "lending.rejected" },
    },
    {
      name: "SDK ValidationError ⇒ notSent",
      error: new ValidationError("bad payload", { cause: undefined as never }),
      expected: { status: "notSent", code: "submission.notSent" },
    },
    {
      name: "L1ActionError(preDispatch) ⇒ notSent",
      error: new L1ActionError("preDispatch", "signing failed"),
      expected: { status: "notSent", code: "submission.notSent" },
    },
    {
      name: "超时 ⇒ unknown",
      error: new HttpRequestError({ detail: "Request timed out after 10000 ms" }),
      expected: { status: "unknown", code: "lending.unconfirmed" },
    },
  ])("$name", async ({ error, expected }) => {
    const refresh = vi.fn(() => Promise.resolve(true));
    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => true,
      submission: submission(() => Promise.reject(error)),
      refreshAuthoritativeState: refresh,
    });
    expect(receipt).toMatchObject(expected);
    expect(refresh).toHaveBeenCalledTimes(expected.status === "unknown" ? 1 : 0);
  });

  it("拒单经写口原文出 agent effect（签名者由写口报出）", async () => {
    const receipt = await submitLendingWriteForReceipt({
      command: supply,
      isOnline: () => true,
      submission: submission(() => Promise.reject(new L1ActionError("rejected", AGENT_MISSING))),
      refreshAuthoritativeState: () => Promise.resolve(true),
    });
    expect(receipt).toMatchObject({
      code: "agent.invalid",
      effect: { kind: "invalidateAgent", agentAddress: agent },
    });
  });
});
