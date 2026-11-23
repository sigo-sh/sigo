// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { checkRemovalRequest, stepAgentRemoval, type AgentRemoval } from "./agentRemovalRelay";

const OLD = "0x" + "a1".repeat(20);
const DEAD = "0x" + "de".repeat(20);
const REQUEST = {
  action: {
    type: "approveAgent",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    agentAddress: DEAD,
    agentName: "sigla-abcdef",
    nonce: 1,
  },
  nonce: 1,
  signature: { r: "0x" + "1".repeat(64), s: "0x" + "2".repeat(64), v: 27 },
};
const T0 = 1_800_000_000_000;

function queued(): AgentRemoval {
  return {
    id: "rm-1",
    sessionId: "s-1",
    agentAddress: OLD,
    agentName: "sigla-abcdef",
    request: REQUEST,
    status: "queued",
    attempts: 0,
    queuedAt: T0,
  };
}

describe("checkRemovalRequest（只中继同名、指向别处的 approveAgent）", () => {
  it("合规的 removal 放行", () => {
    expect(checkRemovalRequest(REQUEST, { agentAddress: OLD, agentName: "sigla-abcdef" })).toBe(
      true,
    );
  });
  it("带 valid_until 后缀（金库只签短效撤销，SIGLA-1702）放行：HL 按去掉后缀的名字同名顶替", () => {
    const suffixed = {
      ...REQUEST,
      action: { ...REQUEST.action, agentName: "sigla-abcdef valid_until 1800000060000" },
    };
    expect(checkRemovalRequest(suffixed, { agentAddress: OLD, agentName: "sigla-abcdef" })).toBe(
      true,
    );
  });
  it.each([
    [
      "后缀前的名字不同",
      {
        ...REQUEST,
        action: { ...REQUEST.action, agentName: "sigla-zzzzzz valid_until 1800000060000" },
      },
    ],
    [
      "后缀不是 13 位毫秒",
      { ...REQUEST, action: { ...REQUEST.action, agentName: "sigla-abcdef valid_until soon" } },
    ],
    ["不是 approveAgent", { ...REQUEST, action: { ...REQUEST.action, type: "withdraw3" } }],
    ["名字不同", { ...REQUEST, action: { ...REQUEST.action, agentName: "sigla-zzzzzz" } }],
    ["仍指向旧 agent", { ...REQUEST, action: { ...REQUEST.action, agentAddress: OLD } }],
    ["nonce 对不上", { ...REQUEST, nonce: 2 }],
    ["缺签名", { action: REQUEST.action, nonce: 1 }],
  ])("%s → 拒绝", (_label, request) => {
    expect(checkRemovalRequest(request, { agentAddress: OLD, agentName: "sigla-abcdef" })).toBe(
      false,
    );
  });
});

describe("stepAgentRemoval（串行中继：提交 → 轮询 userRole 到 missing）", () => {
  it("目标已失效（旧 agent 已不在链上：到期 / 被同名的新登录顶替 / 别处已撤）→ 不提交，直接结束（SIGLA-1710）", async () => {
    const exchange = vi.fn();
    const userRole = vi.fn(async () => "missing");
    const step = await stepAgentRemoval(queued(), { exchange, userRole }, T0);
    expect(userRole).toHaveBeenCalledWith(OLD);
    expect(exchange).not.toHaveBeenCalled();
    expect(step).toEqual({
      item: { ...queued(), status: "done", finishedAt: T0 },
      retryInMs: null,
    });
  });

  it("提交成功 → submitted，1 秒后开始轮询", async () => {
    const exchange = vi.fn(async () => ({ status: "ok", response: { type: "default" } }));
    const step = await stepAgentRemoval(queued(), { exchange, userRole: vi.fn() }, T0);
    expect(exchange).toHaveBeenCalledWith(REQUEST);
    expect(step).toEqual({
      item: { ...queued(), status: "submitted", submittedAt: T0, attempts: 1 },
      retryInMs: 1_000,
    });
  });

  it("HL 拒绝 → failed，记下原文，不再重试", async () => {
    const step = await stepAgentRemoval(
      queued(),
      {
        exchange: async () => ({ status: "err", response: "User has no agent" }),
        userRole: vi.fn(),
      },
      T0,
    );
    expect(step).toEqual({
      item: {
        ...queued(),
        status: "failed",
        attempts: 1,
        error: "User has no agent",
        finishedAt: T0,
      },
      retryInMs: null,
    });
  });

  it("网络失败 → 原地重试，3 次后 failed", async () => {
    const exchange = async () => {
      throw new Error("network");
    };
    const first = await stepAgentRemoval(queued(), { exchange, userRole: vi.fn() }, T0);
    expect(first).toEqual({ item: { ...queued(), attempts: 1 }, retryInMs: 5_000 });
    const last = await stepAgentRemoval(
      { ...queued(), attempts: 2 },
      { exchange, userRole: vi.fn() },
      T0,
    );
    expect(last.item).toMatchObject({ status: "failed", error: "NETWORK" });
  });

  it("已提交：userRole 变 missing → done", async () => {
    const userRole = vi.fn(async () => "missing");
    const step = await stepAgentRemoval(
      { ...queued(), status: "submitted", submittedAt: T0, attempts: 1 },
      { exchange: vi.fn(), userRole },
      T0 + 2_000,
    );
    expect(userRole).toHaveBeenCalledWith(OLD);
    expect(step).toMatchObject({
      item: { status: "done", finishedAt: T0 + 2_000 },
      retryInMs: null,
    });
  });

  it("已提交：还是 agent → 2 秒后再查；60 秒仍未 missing → failed TIMEOUT", async () => {
    const userRole = async () => "agent";
    const submitted = { ...queued(), status: "submitted" as const, submittedAt: T0, attempts: 1 };
    expect(await stepAgentRemoval(submitted, { exchange: vi.fn(), userRole }, T0 + 3_000)).toEqual({
      item: submitted,
      retryInMs: 2_000,
    });
    expect(
      (await stepAgentRemoval(submitted, { exchange: vi.fn(), userRole }, T0 + 60_001)).item,
    ).toMatchObject({ status: "failed", error: "TIMEOUT" });
  });
});
