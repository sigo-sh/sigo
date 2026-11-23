// 云电脑额度用尽卡（ADR-0255 §3，稿 `mobile-bot-chat-computer-usage` · access=byok）：标题 + 对话照常 / 脚本何时恢复 + 「Upgrade」。
// 不出现美元数。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ComputerAllowanceNotice } from "./ComputerAllowanceNotice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) => {
    if (typeof message === "string") return message;
    const text = message.message ?? message.id ?? "";
    return text.replace(/\{(\w+)\}/g, (_, key: string) => message.values?.[key] ?? "");
  };
  // 本地 HH:mm：测试里取 UTC 的时分，断言不受机器时区影响
  const date = (value: Date) => value.toISOString().slice(11, 16);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, date } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000000" }),
}));
vi.mock("../../../../platform/theme/useThemeElevation", () => ({
  useThemeElevation: () => ({ control: "c", overlay: "overlay-shadow", modal: "none" }),
}));
vi.mock("../../../../ui", () => ({ Button: "Button", Card: "Card", Icon: "Icon" }));

async function render(onUpgrade = vi.fn()): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <ComputerAllowanceNotice resetsAt="2026-11-11T00:00:00.000Z" onUpgrade={onUpgrade} />,
    ),
  );
  return renderer;
}

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

function lines(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => flatten(element));
}

describe("ComputerAllowanceNotice", () => {
  it("标题 + 对话照常、脚本何时恢复；不出现美元数", async () => {
    const renderer = await render();
    const text = lines(renderer);
    expect(text).toContain("Your computer is out of today’s usage");
    expect(text).toContain("Chat keeps working on your own key. Scripts can run again at 00:00.");
    expect(text.join(" ")).not.toMatch(/\$/);
    await act(async () => renderer.unmount());
  });

  it("「Upgrade」去用量页", async () => {
    const onUpgrade = vi.fn();
    const renderer = await render(onUpgrade);
    const [button] = renderer.container.queryAll(
      (element) =>
        element.type === "Button" && element.props.testID === "bot-computer-allowance-upgrade",
    );
    expect(flatten(button as TestInstance)).toBe("Upgrade");
    act(() => (button?.props.onPress as () => void)());
    expect(onUpgrade).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
