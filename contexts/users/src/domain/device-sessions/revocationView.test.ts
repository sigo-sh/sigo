import { describe, expect, it } from "vitest";

import type { ComputerDevice } from "./computerSessions";
import type { DeviceSession } from "./deviceSession";
import { isAgentRemovalStatus, revocationViewOf, type RelayedRemoval } from "./revocationView";

// 设备页撤销区的读模型（SIGLA-1710）：待撤销电脑按 server 中继进度分组；链上确认了才说已撤销；中继失败如实回报。

function device(sessionId: string, overrides: Partial<ComputerDevice> = {}): ComputerDevice {
  const session = { sessionId, endedAt: "2026-11-04T00:00:00.000Z" } as DeviceSession;
  return {
    session,
    state: "revokePending",
    agentOnChain: true,
    agentExpiresAt: null,
    activeNow: false,
    ...overrides,
  };
}

const relayed = (sessionId: string, status: RelayedRemoval["status"]) => ({ sessionId, status });
const ids = (devices: readonly ComputerDevice[]) => devices.map((d) => d.session.sessionId);

describe("revocationViewOf", () => {
  it("没在中继里的待撤销：给撤销入口；已登录的电脑不在撤销区", () => {
    const view = revocationViewOf({
      devices: [device("a"), device("live", { state: "active" })],
      removals: [],
      submitted: null,
    });
    expect(ids(view.toRevoke)).toEqual(["a"]);
    expect(view.revoking).toEqual([]);
    expect(view.failed).toBe(false);
    expect(view.removed).toBeNull();
  });

  it("中继排队 / 提交中，或中继报完成但链上还没反映：算正在撤销，不再给入口（离开页面再回来也一样）", () => {
    const view = revocationViewOf({
      devices: [device("q"), device("s"), device("d")],
      removals: [relayed("q", "queued"), relayed("s", "submitted"), relayed("d", "done")],
      submitted: null,
    });
    expect(ids(view.revoking)).toEqual(["q", "s", "d"]);
    expect(view.toRevoke).toEqual([]);
  });

  it("最近一条 removal 失败：如实报失败并重新给入口；之后重签排上了就回到正在撤销", () => {
    expect(
      revocationViewOf({
        devices: [device("a")],
        removals: [relayed("a", "failed")],
        submitted: null,
      }),
    ).toMatchObject({ failed: true, revoking: [] });
    const retried = revocationViewOf({
      devices: [device("a")],
      removals: [relayed("a", "failed"), relayed("a", "queued")],
      submitted: null,
    });
    expect(retried.failed).toBe(false);
    expect(ids(retried.revoking)).toEqual(["a"]);
  });

  it("中继进度读不到：不藏撤销入口（server 按 agent 地址去重，重试无害）", () => {
    const view = revocationViewOf({ devices: [device("a")], removals: null, submitted: null });
    expect(ids(view.toRevoke)).toEqual(["a"]);
    expect(view.failed).toBe(false);
  });

  it("本次签完的那一批都不再挂着交易授权（链上已失效、或本来没上链只结束会话）：才算已移除", () => {
    const batch = [device("a"), device("b")];
    expect(
      revocationViewOf({ devices: [device("a")], removals: [], submitted: batch }).removed,
    ).toBeNull();
    expect(
      revocationViewOf({ devices: [device("other")], removals: [], submitted: batch }).removed,
    ).toEqual(batch);
  });
});

describe("isAgentRemovalStatus", () => {
  it("只认中继的四种状态", () => {
    expect(["queued", "submitted", "done", "failed"].every(isAgentRemovalStatus)).toBe(true);
    expect(isAgentRemovalStatus("pending")).toBe(false);
    expect(isAgentRemovalStatus(1)).toBe(false);
  });
});
