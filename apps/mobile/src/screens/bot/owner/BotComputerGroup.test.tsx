// Bot 设置「Computer」区（SIGLA-2211，规格 §9.5）：状态三态 + 运营封禁、重置二次确认、最近一次重置 / 封禁就地渲染。
import { act, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { executionTargetRuntimeSlot, type ComputerSettingsView } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { BotComputerGroup } from "./BotComputerGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  view: undefined as ComputerSettingsView | undefined,
  isError: false,
  confirm: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../../ui", () => ({
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  useConfirmDestructive: () => state.confirm,
}));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) => {
    if (typeof message === "string") return message;
    const text = message.message ?? message.id ?? "";
    return text.replace(/\{(\w+)\}/g, (_, key: string) => message.values?.[key] ?? "");
  };
  // 固定到日，断言不受机器时区影响
  const date = (value: Date) => value.toISOString().slice(0, 10);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, date } }) };
});

function view(over: Partial<ComputerSettingsView> = {}): ComputerSettingsView {
  return { status: "idle", lastResetAt: null, lastResetBy: null, bannedAt: null, ...over };
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：云电脑视图走 `GET /computer`（没摆 = 一直在读；`isError` = 回 500），重置是 `POST /computer/reset`。
const fake = createTestBotRuntime({
  routes: {
    "GET /computer": () =>
      state.isError ? testBotResponse(500) : (state.view ?? new Promise<never>(() => undefined)),
    "POST /computer/reset": () => undefined,
  },
});
let restoreFetch: () => void = () => undefined;
const SESSION = createTestBotOwnerSession({ userId: "u1" });

async function render(): Promise<{ root: ReturnType<typeof createRoot>; node: TestInstance }> {
  const root = createRoot();
  await act(async () =>
    root.render(
      (
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, fake.runtime),
              bindRuntime(executionTargetRuntimeSlot, fake.runtime),
            ]}
          >
            <BotComputerGroup session={SESSION} demand={ACTIVE_MARKET_DATA_DEMAND} />
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      ) as ReactElement,
    ),
  );
  // 等云电脑视图落定
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  const [group] = root.container.queryAll((element) => element.type === "SettingsGroup");
  return { root, node: group as TestInstance };
}

function rows(node: TestInstance): TestInstance[] {
  return node.children.filter(
    (child): child is TestInstance => typeof child !== "string" && child.type === "SettingsRow",
  );
}

function row(node: TestInstance, testID: string): TestInstance | undefined {
  return rows(node).find((item) => item.props.testID === testID);
}

function note(root: ReturnType<typeof createRoot>): TestInstance {
  const [element] = root.container.queryAll(
    (item) => item.type === "Text" && item.props.testID === "bot-settings-computer-note",
  );
  return element as TestInstance;
}

function noteText(root: ReturnType<typeof createRoot>): string {
  return note(root).children.join("");
}

beforeEach(() => {
  state.view = undefined;
  state.isError = false;
  state.confirm.mockReset();
  state.notify.mockReset();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("BotComputerGroup", () => {
  it("待机：状态 Idle；注释写共用一台 + 待机 + 最近一次重置（触发端）", async () => {
    state.view = view({ lastResetAt: "2026-11-02T14:02:00.000Z", lastResetBy: "web" });
    const { root, node } = await render();
    expect(node.props.caption).toBe("Computer");
    expect(noteText(root)).toContain("A private machine your bots share");
    expect(noteText(root)).toContain("It sleeps when idle.");
    expect(noteText(root)).toContain("Last reset 2026-11-02 from web.");
    expect(note(root).props.className).toContain("text-text-3");
    expect(row(node, "bot-settings-computer-status")?.props.value).toBe("Idle");
    expect(row(node, "bot-settings-computer-reset")).toBeDefined();
    act(() => root.unmount());
  });

  it("运行中：状态 Running", async () => {
    state.view = view({ status: "running" });
    const { root, node } = await render();
    expect(row(node, "bot-settings-computer-status")?.props.value).toBe("Running");
    expect(noteText(root)).toContain("It’s running now.");
    act(() => root.unmount());
  });

  it("没有电脑：Not set up，重置行不出（没东西可重置）", async () => {
    state.view = view({ status: "none" });
    const { root, node } = await render();
    expect(row(node, "bot-settings-computer-status")?.props.value).toBe("Not set up");
    expect(noteText(root)).toContain("It starts the first time a bot needs it.");
    expect(row(node, "bot-settings-computer-reset")).toBeUndefined();
    act(() => root.unmount());
  });

  it("运营封禁：Turned off + 警示点，注释写原因 / 文件保留 / 申诉，重置行不出；不再显示最近一次重置", async () => {
    state.view = view({
      bannedAt: "2026-11-08T09:40:00.000Z",
      lastResetAt: "2026-11-02T14:02:00.000Z",
      lastResetBy: "web",
    });
    const { root, node } = await render();
    const status = row(node, "bot-settings-computer-status");
    expect(status?.props.value).toBe("Turned off");
    expect(status?.props.trailingDot).toBe(true);
    expect(noteText(root)).toContain("We turned it off on 2026-11-08");
    expect(noteText(root)).toContain("your files are kept.");
    expect(noteText(root)).not.toContain("Last reset");
    expect(note(root).props.className).toContain("text-warning");
    expect(row(node, "bot-settings-computer-reset")).toBeUndefined();
    act(() => root.unmount());
  });

  it("视图读不到 / 读失败：整块不渲染", async () => {
    const missing = await render();
    expect(missing.node).toBeUndefined();
    act(() => missing.root.unmount());

    state.isError = true;
    const failed = await render();
    expect(failed.node).toBeUndefined();
    act(() => failed.root.unmount());
  });

  it("重置走二次确认：确认前不发请求，确认后才 mutate；成功提示", async () => {
    state.view = view();
    const { root, node } = await render();
    act(() => (row(node, "bot-settings-computer-reset")?.props.onPress as () => void)());
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(fake.calls.filter((call) => call.method === "POST")).toHaveLength(0);
    const request = state.confirm.mock.calls[0]?.[0] as {
      title: string;
      message: string;
      confirmLabel: string;
      onConfirm: () => void;
    };
    expect(request.title).toBe("Reset your computer?");
    expect(request.message).toContain("Files your bots already shared in chat stay.");
    expect(request.confirmLabel).toBe("Reset computer");
    await act(async () => request.onConfirm());
    await vi.waitFor(() => expect(state.notify).toHaveBeenCalledWith("Computer reset.", "success"));
    expect(fake.calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
      "/computer/reset",
    ]);
    act(() => root.unmount());
  });
});
