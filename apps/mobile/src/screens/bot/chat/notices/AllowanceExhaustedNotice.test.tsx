// 额度耗尽卡（ADR-0239 §9，稿 `mobile-bot-chat` · `allowance=exhausted`）：标题 + 何时恢复 + 「Use your own key」。
// 不出现美元数、模型名、provider。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { AllowanceExhaustedNotice } from "./AllowanceExhaustedNotice";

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

async function render(resetsAt: string | null, onUseOwnKey = vi.fn()): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(<AllowanceExhaustedNotice resetsAt={resetsAt} onUseOwnKey={onUseOwnKey} />),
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

describe("AllowanceExhaustedNotice", () => {
  it("标题 + 恢复时刻；不出现美元数 / 模型名", async () => {
    const renderer = await render("2026-11-05T00:00:00.000Z");
    const text = lines(renderer);
    expect(text).toContain("You’ve reached today’s usage limit");
    expect(text).toContain(
      "Your bots can reply again at 00:00. To keep going now, use your own API key.",
    );
    expect(text.join(" ")).not.toMatch(/\$|deepseek/i);
    await act(async () => renderer.unmount());
  });

  it("还不知道重置时刻（只收到拒绝）⇒ 说「用量重置后」", async () => {
    const renderer = await render(null);
    expect(lines(renderer)).toContain(
      "Your bots can reply again after your usage resets. To keep going now, use your own API key.",
    );
    await act(async () => renderer.unmount());
  });

  it("「Use your own key」去自带 key", async () => {
    const onUseOwnKey = vi.fn();
    const renderer = await render(null, onUseOwnKey);
    const [button] = renderer.container.queryAll(
      (element) => element.type === "Button" && element.props.testID === "bot-allowance-own-key",
    );
    expect(flatten(button as TestInstance)).toBe("Use your own key");
    act(() => (button?.props.onPress as () => void)());
    expect(onUseOwnKey).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
