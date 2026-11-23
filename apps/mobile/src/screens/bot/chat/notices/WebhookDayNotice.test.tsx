// 线程内 webhook 系统提示（SIGLA-2446，ADR-0305 §8）：按种类出标题 / 说明、点名 Routine；「Deliveries」去该 Routine。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { WebhookDayNotice } from "./WebhookDayNotice";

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
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000000" }),
}));
vi.mock("../../../../platform/theme/useThemeElevation", () => ({
  useThemeElevation: () => ({ control: "c", overlay: "overlay-shadow", modal: "none" }),
}));
vi.mock("../../../../ui", () => ({ Button: "Button", Card: "Card", Icon: "Icon" }));

async function render(
  kind: "stale" | "busy" | "daily_limit",
  onOpenRoutine = vi.fn(),
): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <WebhookDayNotice
        notice={{ routineId: "r-1", name: "TV alert", kind }}
        onOpenRoutine={onOpenRoutine}
      />,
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

describe("WebhookDayNotice", () => {
  it.each([
    ["stale", "TV alert skipped late signals today"],
    ["busy", "TV alert turned signals away today"],
    ["daily_limit", "TV alert hit today’s webhook limit"],
  ] as const)("%s：标题点名 Routine", async (kind, title) => {
    const renderer = await render(kind);
    expect(lines(renderer)[0]).toBe(title);
    const [card] = renderer.container.queryAll((element) => element.type === "Card");
    expect(card?.props.testID).toBe(`bot-webhook-notice-${kind}`);
    await act(async () => renderer.unmount());
  });

  it("日量顶满提示建议重新生成地址（安全提示）", async () => {
    const renderer = await render("daily_limit");
    expect(lines(renderer)[1]).toContain("generate a new one in the routine’s settings");
    await act(async () => renderer.unmount());
  });

  it("「Deliveries」去该 Routine", async () => {
    const onOpenRoutine = vi.fn();
    const renderer = await render("busy", onOpenRoutine);
    const [button] = renderer.container.queryAll((element) => element.type === "Button");
    expect(flatten(button as TestInstance)).toBe("Deliveries");
    act(() => (button?.props.onPress as () => void)());
    expect(onOpenRoutine).toHaveBeenCalledWith("r-1");
    await act(async () => renderer.unmount());
  });
});
