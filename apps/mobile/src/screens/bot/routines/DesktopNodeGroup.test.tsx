// Routine 表单「允许使用你的电脑」（SIGLA-2265，稿 `mobile-bot-routines-sheet-form`）：菜单里「关」+ 每台打开着的电脑；
// 绑定的电脑已被移除时保留原 id、出横幅并把值标成 Removed computer。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { executionTargetRuntimeSlot } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { DesktopNodeGroup } from "./DesktopNodeGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  onChange: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-GB" } }) };
});
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../ui", () => ({
  Callout: "Callout",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
}));

const NODES = [
  { nodeId: "n1", name: "Studio Mac", enabled: true },
  { nodeId: "n2", name: "MacBook Air", enabled: true },
  { nodeId: "n3", name: "Office iMac", enabled: false },
];

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：`GET /desktop-nodes` 返回线上 JSON。
const wireNode = (node: (typeof NODES)[number]) => ({
  ...node,
  online: true,
  lastSeenAt: null,
  disabledRemotely: false,
  trusted: false,
  approvers: [],
  commands: [],
  activity: [],
});
const fake = createTestBotRuntime({
  routes: { "GET /desktop-nodes": () => ({ nodes: NODES.map(wireNode) }) },
});
let restoreFetch: () => void = () => undefined;

async function render(value: string | null) {
  const renderer = createRoot();
  await act(async () => {
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(executionTargetRuntimeSlot, fake.runtime),
          ]}
        >
          {createElement(DesktopNodeGroup, {
            session: createTestBotOwnerSession({ userId: "u1" }),
            value,
            onChange: mocks.onChange,
          })}
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(fake.calls.length).toBeGreaterThan(0));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const node = (id: string): TestInstance => {
    const [found] = renderer.container.queryAll((n) => n.props.testID === id);
    if (found === undefined) throw new Error(`missing ${id}`);
    return found;
  };
  return { renderer, node };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("允许使用你的电脑", () => {
  it("菜单 = 关 + 打开着的电脑；选电脑回 id，选关回 null", async () => {
    const { node } = await render(null);
    const row = node("bot-routine-form-computer").props as {
      menu: {
        value: string;
        options: { value: string; label: string }[];
        onSelect: (v: string) => void;
      };
    };
    expect(row.menu.value).toBe("off");
    expect(row.menu.options.map((option) => option.label)).toEqual([
      "Off",
      "Studio Mac",
      "MacBook Air",
    ]);
    act(() => row.menu.onSelect("n2"));
    expect(mocks.onChange).toHaveBeenLastCalledWith("n2");
    act(() => row.menu.onSelect("off"));
    expect(mocks.onChange).toHaveBeenLastCalledWith(null);
  });

  it("绑定的电脑还在：值就是它", async () => {
    const row = (await render("n1")).node("bot-routine-form-computer").props as {
      menu: { value: string };
    };
    expect(row.menu.value).toBe("n1");
  });

  it("绑定的电脑已被移除：出横幅，菜单保留原 id 并标 Removed computer", async () => {
    const { node } = await render("gone");
    expect(node("bot-routine-form-computer-removed")).toBeDefined();
    const row = node("bot-routine-form-computer").props as {
      menu: { value: string; options: { value: string; label: string }[] };
    };
    expect(row.menu.value).toBe("gone");
    expect(row.menu.options).toContainEqual({ value: "gone", label: "Removed computer" });
  });
});
