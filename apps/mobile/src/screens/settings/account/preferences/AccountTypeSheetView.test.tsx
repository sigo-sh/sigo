// SIGLA-503：Account Type sheet body 的呈现契约——三个产品模式（且只有三个）、当前选中态、
// Portfolio Margin 资格提示、pending 期锁改选与提交。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountType } from "@sigla/account";

import { AccountTypeSheetView } from "./AccountTypeSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  Button: ({
    children,
    ...props
  }: {
    children: string;
    disabled?: boolean;
    onPress?: () => void;
  }) =>
    createElement("Button", {
      ...props,
      accessibilityLabel: children,
      accessibilityRole: "button",
    }),
}));

function getByRole(container: TestInstance, role: string, name: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === name,
  );
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function radios(container: TestInstance): TestInstance[] {
  return container.queryAll((element) => element.props.accessibilityRole === "radio");
}

function testIds(container: TestInstance): string[] {
  return container
    .queryAll((element) => typeof element.props.testID === "string")
    .map((element) => element.props.testID as string);
}

async function render(
  overrides: Partial<{
    selected: AccountType;
    disabled: boolean;
    isPending: boolean;
  }> = {},
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <AccountTypeSheetView
        selected={overrides.selected ?? "unified"}
        disabled={overrides.disabled ?? false}
        isPending={overrides.isPending ?? false}
        onSelect={onSelect}
        onConfirm={onConfirm}
      />,
    );
  });
  return renderer;
}

const onSelect = vi.fn();
const onConfirm = vi.fn();

describe("AccountTypeSheetView", () => {
  beforeEach(() => {
    onSelect.mockReset();
    onConfirm.mockReset();
  });

  it("只提供三个产品模式，当前模式选中，选择新模式只回调不提交", async () => {
    const renderer = await render({ selected: "unified" });

    expect(radios(renderer.container).map((r) => r.props.accessibilityLabel)).toEqual([
      "Unified Account (Recommended)",
      "Portfolio Margin",
      "Manual",
    ]);
    expect(
      getByRole(renderer.container, "radio", "Unified Account (Recommended)").props
        .accessibilityState,
    ).toEqual({ disabled: false, selected: true });

    await act(async () => getByRole(renderer.container, "radio", "Manual").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("manual");
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin 选中时展示资格提示，其它模式不展示", async () => {
    const withPortfolio = await render({ selected: "portfolioMargin" });
    expect(testIds(withPortfolio.container)).toContain("portfolio-margin-note");
    await act(async () => withPortfolio.unmount());

    const withManual = await render({ selected: "manual" });
    expect(testIds(withManual.container)).not.toContain("portfolio-margin-note");
    await act(async () => withManual.unmount());
  });

  it("父注入 disabled 时 Confirm 不可按（值没变 / in-flight 由容器裁决）", async () => {
    const renderer = await render({ disabled: true });
    expect(getByRole(renderer.container, "button", "Confirm").props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("pending 期锁住改选，CTA 换成提交中文案", async () => {
    const renderer = await render({ selected: "manual", disabled: true, isPending: true });

    // RN 的 Pressable 由 `disabled` 自己吞掉手势，故断言 disabled 而非模拟点击。
    for (const radio of radios(renderer.container)) {
      expect(radio.props.disabled).toBe(true);
      expect(radio.props.accessibilityState).toMatchObject({ disabled: true });
    }
    expect(getByRole(renderer.container, "button", "Submitting…").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });
});
