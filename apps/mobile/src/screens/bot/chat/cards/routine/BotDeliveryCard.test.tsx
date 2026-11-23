// 来件卡（SIGLA-2447）：信号字段 / 附加数值 / 降级说明 / 其余内容；标外部来件，测试来件带「Test」。
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { RunDelivery } from "@sigla/routines";

import { BotDeliveryCard } from "./BotDeliveryCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-GB" } }) };
});
vi.mock("../../../../../ui", () => ({
  Tag: ({ children }: { children?: ReactNode }) => createElement("Tag", {}, children),
}));

const DELIVERY: RunDelivery = {
  deliveryId: "d1",
  receivedAt: "2026-11-16T08:00:00.000Z",
  signal: { ticker: "BTC", action: "buy", price: "97000" },
  extras: { rsi: 71.5 },
  notes: [{ kind: "invalid_field", field: "size" }],
  rest: "hello world",
  restTruncated: true,
  test: true,
};

function render(delivery: RunDelivery) {
  const renderer = createRoot();
  act(() => renderer.render(<BotDeliveryCard id="m1" delivery={delivery} />));
  const text = () => JSON.stringify(renderer.container.children);
  const has = (id: string) => renderer.container.queryAll((n) => n.props.testID === id).length > 0;
  return { text, has };
}

describe("来件卡", () => {
  it("信号字段按顺序、附加数值、降级说明、其余内容（截断带省略号）都在，并标测试", () => {
    const { text, has } = render(DELIVERY);
    const body = text();
    expect(body).toContain("External webhook delivery");
    expect(has("bot-delivery-signal-m1")).toBe(true);
    expect(has("bot-delivery-extras-m1")).toBe(true);
    expect(has("bot-delivery-notes-m1")).toBe(true);
    expect(has("bot-delivery-test-m1")).toBe(true);
    expect(body).toContain("97000");
    expect(body).toContain("71.5");
    expect(body).toContain("hello world…");
    expect(body.indexOf("ticker")).toBeLessThan(body.indexOf("action"));
  });

  it("空来件显示 Empty delivery，非测试不带 Test 标", () => {
    const { text, has } = render({
      ...DELIVERY,
      signal: {},
      extras: {},
      notes: [],
      rest: "",
      restTruncated: false,
      test: false,
    });
    expect(text()).toContain("Empty delivery");
    expect(has("bot-delivery-test-m1")).toBe(false);
    expect(has("bot-delivery-rest-m1")).toBe(false);
  });
});
