// 空对话（SIGLA-1681，稿 `mobile-bot-chat` empty）：头像 80 + 名字 + 一句说明 + 3 个起手提示，点提示即发送该句。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { BotThreadEmpty } from "./BotThreadEmpty";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
const dismiss = vi.fn();
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: () => dismiss() },
}));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../../ui", () => ({ Chip: "Chip" }));

async function render(onSend = vi.fn()): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <BotThreadEmpty
        name="Morning Brief"
        avatar={{ shape: "bell", color: "amber" }}
        insetTop={108}
        insetBottom={102}
        onSend={onSend}
      />,
    ),
  );
  return renderer;
}

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

describe("BotThreadEmpty", () => {
  it("头像 80 + 名字 + 说明", async () => {
    const renderer = await render();
    const [avatar] = renderer.container.queryAll((element) => element.type === "BotAvatar");
    expect(avatar?.props).toMatchObject({ avatar: { shape: "bell", color: "amber" }, size: 80 });
    const lines = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => flatten(element));
    expect(lines).toContain("Morning Brief");
    expect(lines).toContain(
      "What should I do for you? Say it in your own words — I’ll set up the checks and the schedule.",
    );
    await act(async () => renderer.unmount());
  });

  it("3 个起手提示，点按即发送该句", async () => {
    const onSend = vi.fn();
    const renderer = await render(onSend);
    const chips = renderer.container.queryAll(
      (element) =>
        element.type === "Chip" &&
        typeof element.props.testID === "string" &&
        element.props.testID.startsWith("bot-starter-"),
    );
    expect(chips.every((chip) => chip.props.variant === "suggestion")).toBe(true);
    expect(chips.map((chip) => flatten(chip))).toEqual([
      "Brief me every morning at 8",
      "Warn me when margin gets tight",
      "Watch HYPE funding for me",
    ]);
    (chips[1]?.props as { onPress: () => void }).onPress();
    expect(onSend).toHaveBeenCalledWith("Warn me when margin gets tight");
    await act(async () => renderer.unmount());
  });

  it("点空白处收键盘", async () => {
    const renderer = await render();
    const [empty] = renderer.container.queryAll(
      (element) => element.type === "Pressable" && element.props.testID === "bot-thread-empty",
    );
    dismiss.mockClear();
    (empty?.props as { onPress: () => void }).onPress();
    expect(dismiss).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});
