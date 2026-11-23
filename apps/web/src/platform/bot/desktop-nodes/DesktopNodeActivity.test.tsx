// @vitest-environment jsdom
// 电脑详情「最近活动」（SIGLA-2260，规格 §10.1）：6 个所有者级 stage 各一行；不认识的 stage 不渲染。
import { describe, expect, it } from "vitest";

import type { DesktopNodeActivityView } from "@sigla/execution-target";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { DesktopNodeActivity } from "./DesktopNodeActivity";

function event(
  stage: DesktopNodeActivityView["stage"],
  over: Partial<DesktopNodeActivityView> = {},
): DesktopNodeActivityView {
  return {
    stage,
    at: "2026-11-11T00:00:00.000Z",
    on: null,
    by: null,
    reason: null,
    action: null,
    deviceName: null,
    code: null,
    ...over,
  };
}

describe("DesktopNodeActivity", () => {
  it("6 种 stage 都渲染成一行", () => {
    const activity = [
      event("desktop_node_enrolled"),
      event("desktop_node_removed"),
      event("desktop_node_disabled"),
      event("desktop_trust_changed", { on: true }),
      event("desktop_approver_changed", { action: "added", deviceName: "iPhone 16" }),
      event("desktop_security_incident", { code: "canary_breach" }),
    ];
    render(<DesktopNodeActivity activity={activity} />);
    for (const item of activity)
      expect(screen.getByTestId(`bot-settings-node-activity-${item.stage}`)).toBeTruthy();
  });

  it("信任关闭记哪一端；审批手机删除带名字；事故带信号码", () => {
    render(
      <DesktopNodeActivity
        activity={[
          event("desktop_trust_changed", { on: false, by: "remote" }),
          event("desktop_approver_changed", { action: "removed", deviceName: "Old iPhone" }),
          event("desktop_security_incident", { code: "approval_signature_invalid" }),
        ]}
      />,
    );
    expect(screen.getByTestId("bot-settings-node-activity").textContent).toContain(
      "Trust turned off from another device",
    );
    expect(screen.getByTestId("bot-settings-node-activity").textContent).toContain(
      "Approval phone removed: Old iPhone",
    );
    expect(screen.getByTestId("bot-settings-node-activity").textContent).toContain(
      "Security incident reported: approval_signature_invalid",
    );
  });

  it("没有活动不渲染", () => {
    const { container } = render(<DesktopNodeActivity activity={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
