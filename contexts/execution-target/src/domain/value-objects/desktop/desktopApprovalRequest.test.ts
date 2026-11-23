import { describe, expect, it } from "vitest";

import {
  desktopApprovalOpen,
  desktopApprovalStatusOf,
  type DesktopApprovalRequestView,
} from "./desktopApprovalRequest";

const VIEW: DesktopApprovalRequestView = {
  requestId: "q1",
  nodeId: "n1",
  nodeName: "MacBook Pro",
  actionHash: "h1",
  content: {
    botName: "Scout",
    userIntent: "Read my funding notes",
    category: "browser",
    fields: [{ kind: "url", value: "https://example.com/" }],
    tainted: true,
    background: false,
  },
  expiresAt: "2026-11-11T00:05:00.000Z",
  status: "pending",
  by: null,
  byName: null,
  approverId: "ap1",
};

describe("手机批准卡视图（SIGLA-2253，规格 §4.3 / §4.4）", () => {
  it("节点确认状态 → 批准请求状态：允许 / 拒绝是结论，超时 / 不在 / 停止都是不再等；等待 / 信任不改", () => {
    expect(desktopApprovalStatusOf("allowed")).toBe("allowed");
    expect(desktopApprovalStatusOf("denied")).toBe("denied");
    expect(desktopApprovalStatusOf("timeout")).toBe("closed");
    expect(desktopApprovalStatusOf("user_away")).toBe("closed");
    expect(desktopApprovalStatusOf("stopped")).toBe("closed");
    expect(desktopApprovalStatusOf("pending")).toBeNull();
    expect(desktopApprovalStatusOf("trusted")).toBeNull();
  });

  it("还在等 = pending 且未过期", () => {
    const at = new Date("2026-11-11T00:04:59.999Z");
    expect(desktopApprovalOpen(VIEW, at)).toBe(true);
    expect(desktopApprovalOpen(VIEW, new Date("2026-11-11T00:05:00.000Z"))).toBe(false);
    expect(desktopApprovalOpen({ ...VIEW, status: "allowed" }, at)).toBe(false);
  });
});
