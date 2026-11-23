import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMobileThemeStore } from "../../../platform/theme/themeState";
import { SettingsRow } from "../settings-row/SettingsRow";
import { SettingsGroup } from "./SettingsGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  Platform: { OS: "ios" },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// SettingsRow 的 menu 控件挂 Menu（@expo/ui 原生模块），本测不涉及
vi.mock("../menu/Menu", () => ({ Menu: () => null }));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function byTestID(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${testID}`);
  return match;
}

afterEach(() => {
  useMobileThemeStore.setState({ resolved: "dark" });
});

// 分隔线挂在行内层主体（SIGLA-2070：从文字起点起，不碰左缘），不在 testID 所在外层
function rowDivider(container: TestInstance, testID: string): string {
  return byTestID(container, testID)
    .queryAll((element) => String(element.props.className ?? "").includes("min-h-[52px]"))
    .map((element) => String(element.props.className))
    .join(" ");
}

describe("SettingsGroup", () => {
  it("静态 children 只给非末行画 hair 分隔", () => {
    const container = render(
      <SettingsGroup>
        <SettingsRow label="First" testID="first-row" />
        <SettingsRow label="Last" testID="last-row" />
      </SettingsGroup>,
    );

    expect(rowDivider(container, "first-row")).toContain("border-b border-hair");
    expect(rowDivider(container, "last-row")).not.toContain("border-b");
  });

  it("SettingsRow 显式 last 值压过 SettingsGroup 自动判定", () => {
    const container = render(
      <SettingsGroup>
        <SettingsRow label="First" last testID="first-row" />
        <SettingsRow label="Last" last={false} testID="last-row" />
      </SettingsGroup>,
    );

    expect(rowDivider(container, "first-row")).not.toContain("border-b");
    expect(rowDivider(container, "last-row")).toContain("border-b border-hair");
  });

  it("无 onPress 时渲染静态行且不产生 Pressable", () => {
    const container = render(
      <SettingsRow label="Static" control={<Text>Value</Text>} testID="static-row" />,
    );

    expect(byTestID(container, "static-row").type).toBe("View");
    expect(container.queryAll((element) => element.type === "Pressable")).toHaveLength(0);
    expect(container.queryAll((element) => element.props.children === "Value")).toHaveLength(1);
  });

  it("可点行把 accessibility 与 testID 原样透传到 Pressable", () => {
    const accessibilityState = { selected: true };
    const onPress = vi.fn();
    const container = render(
      <SettingsRow
        label="Dark"
        onPress={onPress}
        accessibilityRole="radio"
        accessibilityState={accessibilityState}
        accessibilityLabel="Dark theme"
        testID="theme-option-dark"
      />,
    );

    const row = byTestID(container, "theme-option-dark");
    expect(row.type).toBe("Pressable");
    expect(row.props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState,
      accessibilityLabel: "Dark theme",
      onPress,
    });
  });

  it("footer 字串渲染成卡片下方的分组注释", () => {
    const container = render(
      <SettingsGroup footer="Shared by all your bots.">
        <SettingsRow label="Only" />
      </SettingsGroup>,
    );

    const footer = container.queryAll(
      (element) => element.type === "Text" && element.props.children === "Shared by all your bots.",
    );
    expect(footer).toHaveLength(1);
  });

  it("caption 渲染成卡片上方的分组页眉", () => {
    const container = render(
      <SettingsGroup caption="Today">
        <SettingsRow label="Only" />
      </SettingsGroup>,
    );

    expect(
      container.queryAll(
        (element) => element.type === "Text" && element.props.children === "Today",
      ),
    ).toHaveLength(1);
  });

  it("fill 让卡片吃满剩余高度（组内自带虚拟化列表的消费点）", () => {
    const container = render(
      <SettingsGroup fill>
        <SettingsRow label="Only" />
      </SettingsGroup>,
    );
    const surface = container.queryAll(
      (element) => element.type === "View" && String(element.props.className).includes("bg-card"),
    )[0];

    expect(String(surface?.props.className)).toContain("flex-1");
  });

  it("卡片取 inset grouped 分区圆角（iOS 实测 26）", () => {
    const container = render(
      <SettingsGroup>
        <SettingsRow label="Only" />
      </SettingsGroup>,
    );
    const surface = container.queryAll(
      (element) => element.type === "View" && String(element.props.className).includes("bg-card"),
    )[0];

    expect(surface?.props.style).toEqual([{ borderRadius: 26, padding: 0 }, undefined]);
  });

  it("light 档沿用 Card 的无边框填充面", () => {
    useMobileThemeStore.setState({ resolved: "light" });

    const container = render(
      <SettingsGroup>
        <SettingsRow label="Only" />
      </SettingsGroup>,
    );
    const surface = container.queryAll(
      (element) => element.type === "View" && String(element.props.className).includes("bg-card"),
    )[0];

    expect(String(surface?.props.className)).not.toContain("border");
  });
});
