// webhook 地址区（SIGLA-2447）：尚未生成 / 已生成两态；生成后完整地址只在行内提示框出现一次，点 Done 即丢、重新挂载也找不回；撤销先过确认。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { routinesRuntimeSlot, type RoutineWebhookView } from "@sigla/routines";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { WebhookAddressGroup } from "./WebhookAddressGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });
const URL = "https://hooks.example/v1/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  copy: vi.fn(),
}));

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
vi.mock("./routineCopy", () => ({ useRoutineFailureMessage: () => () => "failure" }));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Button: passthrough("Button"),
    // 真组件把 action 渲染成底行小钮：mock 照样渲染出来，才能点 Done
    Callout: function Callout({
      children,
      action,
      ...props
    }: {
      children?: ReactNode;
      action?: { onPress: () => void; testID?: string };
    }) {
      return createElement(
        "Callout",
        props,
        children,
        action === undefined
          ? null
          : createElement("Button", { testID: action.testID, onPress: action.onPress }),
      );
    },
    FieldError: passthrough("FieldError"),
    SettingsGroup: passthrough("SettingsGroup"),
    // 真组件把 sub 渲染在 label 下：mock 照样渲染，掩码才查得到
    SettingsRow: function SettingsRow({ sub, ...props }: { sub?: ReactNode }) {
      return createElement("SettingsRow", props, sub);
    },
    useConfirmDestructive: () => mocks.confirm,
    useCopy: () => ({ copy: mocks.copy, isCopied: () => false }),
  };
});

const GENERATED: RoutineWebhookView = {
  hasAddress: true,
  keyVersion: 1,
  last4: "d5rM",
  createdAt: "2026-11-16T08:00:00Z",
  lastDeliveryAt: null,
  todayNotices: [],
};

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：生成 / 撤销地址的请求落在路由表里，在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "POST /bots/:botId/routines/:routineId/webhook": { url: URL, webhook: GENERATED },
    "DELETE /bots/:botId/routines/:routineId/webhook": undefined,
  },
});
let restoreFetch: () => void = () => undefined;
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

function render(webhook: RoutineWebhookView | null) {
  const renderer = createRoot();
  act(() =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(routinesRuntimeSlot, fake.runtime),
          ]}
        >
          <WebhookAddressGroup session={SESSION} botId="b1" routineId="r1" webhook={webhook} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  const find = (id: string): TestInstance | undefined =>
    renderer.container.queryAll((n) => n.props.testID === id)[0];
  const press = (id: string) => {
    const node = find(id);
    if (node === undefined) throw new Error(`missing ${id}`);
    act(() => (node.props as { onPress: () => void }).onPress());
  };
  return { find, press, renderer };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("两态", () => {
  it("尚未生成：只有「Generate address」，没有掩码和撤销", () => {
    const { find } = render(null);
    expect((find("bot-routine-webhook-status")!.props as { label: string }).label).toBe(
      "No address yet",
    );
    expect((find("bot-routine-webhook-generate")!.props as { label: string }).label).toBe(
      "Generate address",
    );
    expect(find("bot-routine-webhook-revoke")).toBeUndefined();
    expect(find("bot-routine-webhook-reveal")).toBeUndefined();
  });

  it("已生成：掩码带版本与末 4 位、可重新生成与撤销，不出现完整地址", () => {
    const { find } = render(GENERATED);
    expect((find("bot-routine-webhook-status")!.props as { label: string }).label).toBe(
      "Address generated",
    );
    expect(JSON.stringify(find("bot-routine-webhook-mask")!.props.children)).toContain(
      "hooks.…/v1/••••d5rM",
    );
    expect((find("bot-routine-webhook-generate")!.props as { label: string }).label).toBe(
      "Regenerate",
    );
    expect(find("bot-routine-webhook-revoke")).toBeDefined();
    expect(find("bot-routine-webhook-url")).toBeUndefined();
  });
});

describe("一次性展示", () => {
  it("生成成功后显示完整地址并可复制；点 Done 即丢，重新挂载也找不回", async () => {
    const { find, press } = render(null);
    press("bot-routine-webhook-generate");
    await settle();
    expect(find("bot-routine-webhook-url")!.props.children).toBe(URL);
    expect((find("bot-routine-webhook-status")!.props as { label: string }).label).toBe(
      "Address generated",
    );
    press("bot-routine-webhook-copy");
    expect(mocks.copy).toHaveBeenCalledWith(URL);
    press("bot-routine-webhook-copy-template");
    expect(mocks.copy).toHaveBeenLastCalledWith(expect.stringContaining("{{ticker}}"));
    press("bot-routine-webhook-reveal-done");
    expect(find("bot-routine-webhook-url")).toBeUndefined();
  });

  it("没点 Done 就离开再回来：地址同样找不回（只活在组件状态里）", async () => {
    const first = render(null);
    first.press("bot-routine-webhook-generate");
    await settle();
    expect(first.find("bot-routine-webhook-url")).toBeDefined();
    act(() => first.renderer.unmount());
    const second = render(GENERATED);
    expect(second.find("bot-routine-webhook-url")).toBeUndefined();
  });
});

describe("确认", () => {
  it("重新生成先过确认，确认前不发请求", async () => {
    const { press } = render(GENERATED);
    press("bot-routine-webhook-generate");
    expect(fake.calls).toHaveLength(0);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    act(() => (mocks.confirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());
    await settle();
    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /bots/b1/routines/r1/webhook",
    ]);
  });

  it("撤销先过确认，成功后回到尚未生成", async () => {
    const { find, press } = render(GENERATED);
    press("bot-routine-webhook-revoke");
    expect(fake.calls).toHaveLength(0);
    act(() => (mocks.confirm.mock.calls[0]![0] as { onConfirm: () => void }).onConfirm());
    await settle();
    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "DELETE /bots/b1/routines/r1/webhook",
    ]);
    expect((find("bot-routine-webhook-status")!.props as { label: string }).label).toBe(
      "No address yet",
    );
  });
});
