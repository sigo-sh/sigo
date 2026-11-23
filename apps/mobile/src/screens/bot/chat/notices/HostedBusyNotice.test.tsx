// 托管熔断卡（ADR-0239 §8，稿 `mobile-bot-chat` · `allowance=busy`）：标题 + 稍后再试 / 用自己的 key + 「Use your own key」。
// 不出现预算 / 美元数 / 模型名 / provider。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { HostedBusyNotice } from "./HostedBusyNotice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000000" }),
}));
vi.mock("../../../../platform/theme/useThemeElevation", () => ({
  useThemeElevation: () => ({ control: "c", overlay: "overlay-shadow", modal: "none" }),
}));
vi.mock("../../../../ui", () => ({ Button: "Button", Card: "Card", Icon: "Icon" }));

async function render(onUseOwnKey = vi.fn()): Promise<Root> {
  const renderer = createRoot();
  await act(async () => renderer.render(<HostedBusyNotice onUseOwnKey={onUseOwnKey} />));
  return renderer;
}

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

describe("HostedBusyNotice", () => {
  it("照稿：标题 + 正文；不出现美元数 / 模型名", async () => {
    const renderer = await render();
    const text = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => flatten(element));
    expect(text).toEqual([
      "Your bot is busy right now",
      "Try again in a few minutes, or use your own API key to keep going.",
    ]);
    expect(text.join(" ")).not.toMatch(/\$|deepseek|budget/i);
    await act(async () => renderer.unmount());
  });

  it("「Use your own key」去自带 key", async () => {
    const onUseOwnKey = vi.fn();
    const renderer = await render(onUseOwnKey);
    const [button] = renderer.container.queryAll(
      (element) => element.type === "Button" && element.props.testID === "bot-hosted-busy-own-key",
    );
    expect(flatten(button as TestInstance)).toBe("Use your own key");
    act(() => (button?.props.onPress as () => void)());
    expect(onUseOwnKey).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
