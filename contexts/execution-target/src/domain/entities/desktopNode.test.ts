import { describe, expect, it } from "vitest";

import {
  DESKTOP_NODE_NAME_MAX,
  desktopNodeIsCandidate,
  uniqueDesktopNodeName,
  type DesktopNode,
} from "./desktopNode";

describe("uniqueDesktopNodeName（所有者内唯一，ADR-0261 §4）", () => {
  it("不重名用原名，重名加序号，序号跳过已占用的", () => {
    expect(uniqueDesktopNodeName("MacBook Pro", [])).toBe("MacBook Pro");
    expect(uniqueDesktopNodeName("MacBook Pro", ["MacBook Pro"])).toBe("MacBook Pro (2)");
    expect(uniqueDesktopNodeName("MacBook Pro", ["MacBook Pro", "MacBook Pro (2)"])).toBe(
      "MacBook Pro (3)",
    );
  });
  it("比较不分大小写、去首尾空白，空名回落 Mac", () => {
    expect(uniqueDesktopNodeName("  macbook pro ", ["MacBook Pro"])).toBe("macbook pro (2)");
    expect(uniqueDesktopNodeName("   ", [])).toBe("Mac");
  });
  it("超长名截断，加序号后仍不超上限", () => {
    const long = "x".repeat(100);
    const first = uniqueDesktopNodeName(long, []);
    expect(Array.from(first)).toHaveLength(DESKTOP_NODE_NAME_MAX);
    const second = uniqueDesktopNodeName(long, [first]);
    expect(Array.from(second).length).toBeLessThanOrEqual(DESKTOP_NODE_NAME_MAX);
    expect(second.endsWith(" (2)")).toBe(true);
  });
});

describe("desktopNodeIsCandidate（规格 §3.2）", () => {
  const node: DesktopNode = {
    nodeId: "n1",
    name: "Mac",
    parentSessionId: "s1",
    status: "active",
    publicKey: "k",
    mirror: { enabled: true, trusted: false, approvers: [], capabilities: {} },
    disabledRemotely: false,
    appVersion: "1.0.0",
    lastSeenAt: null,
    createdAt: "2026-11-10T00:00:00.000Z",
  };
  it("本机开关开 + 没被远程关 + 已认领 = 候选；信任与否不影响", () => {
    expect(desktopNodeIsCandidate(node)).toBe(true);
    expect(desktopNodeIsCandidate({ ...node, mirror: { ...node.mirror!, trusted: true } })).toBe(
      true,
    );
  });
  it("本机关、远程关、未认领、没镜像都不是候选", () => {
    expect(desktopNodeIsCandidate({ ...node, mirror: { ...node.mirror!, enabled: false } })).toBe(
      false,
    );
    expect(desktopNodeIsCandidate({ ...node, disabledRemotely: true })).toBe(false);
    expect(desktopNodeIsCandidate({ ...node, status: "enrolling" })).toBe(false);
    expect(desktopNodeIsCandidate({ ...node, mirror: null })).toBe(false);
  });
});
