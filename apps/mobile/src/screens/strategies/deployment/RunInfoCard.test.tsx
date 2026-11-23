// 部署页「版本 / 静音」卡（SIGLA-1884；出处 2026-11-18 起并进页头）上的「Go live with this setup」（SIGLA-2053，稿 `mobile-deployment` 的 isPaper 行）：
// 部署页只在模拟部署、且服务端实盘开关打开时给 `onGoLive`；给了就在卡底多一行，点它开实盘流程。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { Deployment } from "@sigla/strategy";

import { RunInfoCard } from "./DeploymentSections";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    d: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof d === "string"
      ? d
      : (d.message ?? d.id ?? "").replace(/\{(\w+)\}/g, (_, key: string) =>
          String(d.values?.[key] ?? ""),
        );
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
  };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../bot/BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../../ui", () => ({
  AreaCurve: "AreaCurve",
  Card: "Card",
  Icon: "Icon",
  Row: "Row",
  SettingsRow: "SettingsRow",
  Tag: "Tag",
  Toggle: "Toggle",
  toneClass: () => "",
}));

const PAPER = {
  id: "paper-1",
  mode: "paper",
  status: "running",
  startedAt: Date.UTC(2026, 10, 1),
  muted: false,
  provenance: null,
} as unknown as Deployment;

function render(onGoLive?: () => void) {
  const renderer = createRoot();
  act(() =>
    renderer.render(
      createElement(RunInfoCard, {
        deployment: PAPER,
        versionNumber: 3,
        onSwitchVersion: vi.fn(),
        onMute: vi.fn(),
        muting: false,
        ...(onGoLive === undefined ? {} : { onGoLive }),
      }),
    ),
  );
  return renderer.container;
}

const rows = (root: TestInstance) =>
  root
    .queryAll((element) => element.type === "SettingsRow")
    .map((row) => [row.props.label, row.props.last === true]);

describe("RunInfoCard：照此开实盘的入口（SIGLA-2053）", () => {
  it("给了 onGoLive：卡底多一行「Go live with this setup」，点它开实盘流程", () => {
    const onGoLive = vi.fn();
    const root = render(onGoLive);

    expect(rows(root)).toEqual([
      ["Version", false],
      ["Mute notifications", false],
      ["Go live with this setup", true],
    ]);
    const [goLive] = root.queryAll((element) => element.props.testID === "deployment-go-live");
    act(() => goLive!.props.onPress());
    expect(onGoLive).toHaveBeenCalledTimes(1);
  });

  it("没给（实盘开关关着、或本身是实盘部署）：没有这一行", () => {
    expect(rows(render())).toEqual([
      ["Version", false],
      ["Mute notifications", true],
    ]);
  });
});
