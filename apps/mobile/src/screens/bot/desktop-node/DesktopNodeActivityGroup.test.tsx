// 电脑详情「最近活动」（SIGLA-2261，对齐 web SIGLA-2260）：6 个 stage 各一句人话 + 时刻，新的在前照读模型顺序；没有活动整组不出。
import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DesktopNodeActivityView } from "@sigla/execution-target";

import { DesktopNodeActivityGroup } from "./DesktopNodeActivityGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", warning: "#fa0" }),
}));
vi.mock("../../../ui", () => ({
  Icon: "Icon",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
}));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) => {
    if (typeof message === "string") return message;
    const text = message.message ?? message.id ?? "";
    return text.replace(/\{(\w+)\}/g, (_, key: string) => message.values?.[key] ?? "");
  };
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});

const base: DesktopNodeActivityView = {
  stage: "desktop_node_enrolled",
  at: "2026-11-11T10:00:00.000Z",
  on: null,
  by: null,
  reason: null,
  action: null,
  deviceName: null,
  code: null,
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function render(activity: readonly DesktopNodeActivityView[]) {
  act(() => {
    root = createRoot();
    root.render((<DesktopNodeActivityGroup activity={activity} />) as ReactElement);
  });
  return root!.container;
}

function rowText(row: TestInstance): string {
  const label = row.props["label"] as ReactElement<{ children: ReactElement[] }>;
  const text = label.props.children[1] as ReactElement<{ children: string }>;
  return text.props.children;
}

describe("DesktopNodeActivityGroup", () => {
  it("6 个 stage 各出一句人话（信任 / 移除按字段分支），行序照读模型、带时刻", () => {
    const tree = render([
      { ...base, stage: "desktop_security_incident", code: "helper_signature" },
      {
        ...base,
        stage: "desktop_approver_changed",
        action: "removed",
        deviceName: "iPhone 17 Pro",
      },
      { ...base, stage: "desktop_approver_changed", action: "added", deviceName: "iPhone 17e" },
      { ...base, stage: "desktop_trust_changed", on: false, by: "remote" },
      { ...base, stage: "desktop_trust_changed", on: false, by: "desktop" },
      { ...base, stage: "desktop_trust_changed", on: true },
      { ...base, stage: "desktop_node_disabled" },
      { ...base, stage: "desktop_node_removed", reason: "session_ended" },
      { ...base, stage: "desktop_node_enrolled" },
    ]);
    const [group] = tree.queryAll((node) => node.type === "SettingsGroup");
    expect(group?.props["caption"]).toBe("Recent activity");
    const rows = tree.queryAll((node) => node.type === "SettingsRow");
    expect(rows.map(rowText)).toEqual([
      "Security incident reported: helper_signature",
      "Approval phone removed: iPhone 17 Pro",
      "Approval phone added: iPhone 17e",
      "Trust turned off from another device",
      "Trust turned off on this computer",
      "Trust turned on",
      "Turned off from another device",
      "Removed because the session ended",
      "Added as a computer",
    ]);
    expect(String(rows[0]?.props["value"])).not.toBe("");
    expect(rows.at(-1)?.props["last"]).toBe(true);
  });

  it("没有活动：整组不出", () => {
    const tree = render([]);
    expect(tree.queryAll((node) => node.type === "SettingsGroup")).toHaveLength(0);
  });
});
