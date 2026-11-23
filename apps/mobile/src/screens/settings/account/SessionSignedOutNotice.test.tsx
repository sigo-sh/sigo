// 会话明确失效后入口上的一行提示（SIGLA-2066）：按原因给不同文案，点了才走登录，不自动弹。
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SessionSignedOutNotice } from "./SessionSignedOutNotice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ warning: "#f90", short: "#f00", text3: "#999" }),
}));
vi.mock("../../../ui", () => ({ Icon: "Icon" }));

async function render(node: ReactElement): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(node));
  return renderer;
}

function textOf(renderer: Root): string {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""))
    .join("|");
}

function pressable(renderer: Root) {
  return renderer.container.queryAll((element) => element.type === "Pressable");
}

describe("SessionSignedOutNotice", () => {
  it("闲置过期：「登录已过期，点击重新登录」，点了才登录", async () => {
    const onSignIn = vi.fn();
    const renderer = await render(
      <SessionSignedOutNotice reason="expired" onSignIn={onSignIn} testID="notice" />,
    );
    expect(textOf(renderer)).toBe("Sign-in expired. Tap to sign in again.");
    expect(onSignIn).not.toHaveBeenCalled();

    const [row] = pressable(renderer);
    await act(async () => row?.props.onPress());
    expect(onSignIn).toHaveBeenCalledOnce();
  });

  it("判定被盗：换成安全退出的文案", async () => {
    const renderer = await render(
      <SessionSignedOutNotice reason="compromised" onSignIn={vi.fn()} testID="notice" />,
    );
    expect(textOf(renderer)).toBe("Signed out to keep your account safe. Please sign in again.");
  });

  it("没有失效原因 ⇒ 不渲染", async () => {
    const renderer = await render(
      <SessionSignedOutNotice reason={null} onSignIn={vi.fn()} testID="notice" />,
    );
    expect(pressable(renderer)).toHaveLength(0);
  });
});
