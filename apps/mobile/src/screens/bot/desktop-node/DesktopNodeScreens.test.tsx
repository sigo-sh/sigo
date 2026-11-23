// 执行端两屏（SIGLA-2261）：列表的摘要行与空态；电脑详情远程只能收紧——开关 / 信任只能关不能开、审批手机只能删、后台命令只能停，
// 关 / 删 / 移除先二次确认。
import { act, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { executionTargetRuntimeSlot, type DesktopNodeView } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { DesktopNodeScreen } from "./DesktopNodeScreen";
import { DesktopNodesScreen } from "./DesktopNodesScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  nodes: undefined as DesktopNodeView[] | undefined,
  confirm: vi.fn(),
  notify: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  present: vi.fn(),
  /** 关信任的请求是否回失败（电脑离线 = 409）。 */
  untrustFails: false,
}));

vi.mock("react-native", () => ({
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.push, back: state.back }),
  useLocalSearchParams: () => ({ node: "node-1" }),
}));
const SESSION = createTestBotOwnerSession({ userId: "u1" });
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
vi.mock("../useOwnerSessionSheet", () => ({
  useOwnerSessionSheet: () => ({ controller: {}, subject: null, present: state.present }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../../ui", () => ({
  Button: "Button",
  Field: "Field",
  FieldError: "FieldError",
  Header: "Header",
  LoadingPanel: "LoadingPanel",
  Screen: "Screen",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  Sheet: "Sheet",
  SheetHeader: "SheetHeader",
  SheetScrollView: "SheetScrollView",
  sheetBodyListMaxHeight: (height: number) => height + 1,
  StatePanel: "StatePanel",
  Toggle: "Toggle",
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
  const date = (value: Date) => value.toISOString().slice(0, 16);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, date, number: String } }),
  };
});

function node(over: Partial<DesktopNodeView> = {}): DesktopNodeView {
  return {
    nodeId: "node-1",
    name: "Studio Mac",
    online: true,
    lastSeenAt: "2026-11-11T10:00:00.000Z",
    enabled: true,
    disabledRemotely: false,
    trusted: true,
    approvers: [{ approverId: "ap-1", deviceName: "Leen's iPhone" }],
    commands: [
      {
        commandId: "cmd-1",
        botId: "b1",
        summary: "codex exec",
        state: "running",
        startedAt: "2026-11-11T10:00:00.000Z",
        endedAt: null,
        exitCode: null,
        killedReason: null,
      },
    ],
    activity: [],
    ...over,
  } as DesktopNodeView;
}

let root: Root | null = null;

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：执行端列表 / 云电脑摘要走路由表，收紧动作的请求在 `fake.calls` 断言。
const noContent = () => undefined;
const fake = createTestBotRuntime({
  routes: {
    "GET /desktop-nodes": () =>
      state.nodes === undefined ? new Promise<never>(() => undefined) : { nodes: state.nodes },
    "GET /computer": () => ({
      status: "idle",
      lastResetAt: null,
      lastResetBy: null,
      bannedAt: null,
    }),
    "POST /desktop-nodes/:nodeId/disable": noContent,
    "POST /desktop-nodes/:nodeId/trust": () =>
      state.untrustFails ? testBotResponse(409, { error: "NODE_OFFLINE" }) : undefined,
    "DELETE /desktop-nodes/:nodeId": noContent,
    "DELETE /desktop-nodes/:nodeId/approvers/:approverId": noContent,
    "POST /desktop-nodes/:nodeId/commands/:commandId/stop": noContent,
  },
});
let restoreFetch: () => void = () => undefined;
/** 写请求（列表 GET 之外）。 */
const writes = () => fake.calls.filter((call) => call.method !== "GET");

async function render(element: ReactElement) {
  root = createRoot();
  await act(async () =>
    root!.render(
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
          {element}
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 等列表 / 云电脑摘要落定
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return root!.container;
}

/** 按 testID 找宿主；行替身不渲染 `control`，故也查各行 `control` 里的元素（只用到它的 props）。 */
function byTestID(
  tree: Awaited<ReturnType<typeof render>>,
  testID: string,
): { props: Record<string, unknown> } {
  const [found] = tree.queryAll((item) => item.props["testID"] === testID);
  if (found !== undefined) return found;
  const control = tree
    .queryAll((item) => item.type === "SettingsRow")
    .map((row) => row.props["control"] as { props: Record<string, unknown> } | undefined)
    .find((element) => element?.props["testID"] === testID);
  if (control === undefined) throw new Error(`missing ${testID}`);
  return control;
}

/** 二次确认：取最后一次 confirm 请求并点「确认」。 */
async function confirmLast() {
  const request = state.confirm.mock.calls.at(-1)?.[0] as { onConfirm: () => void };
  await act(async () => request.onConfirm());
}

beforeEach(() => {
  state.nodes = undefined;
  state.untrustFails = false;
  for (const fn of [state.confirm, state.notify, state.push, state.back, state.present])
    fn.mockReset();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});

afterEach(() => {
  act(() => root?.unmount());
  restoreFetch();
});

describe("DesktopNodesScreen（执行端列表）", () => {
  it("云电脑摘要 + 每台电脑一行（在线 / 信任态），点行进详情", async () => {
    state.nodes = [
      node(),
      node({ nodeId: "node-2", name: "Work Mac", trusted: false, online: false }),
    ];
    const tree = await render(<DesktopNodesScreen />);
    expect(byTestID(tree, "bot-computers-cloud").props["value"]).toBe("Idle");
    const first = byTestID(tree, "bot-computers-node-node-1");
    expect(first.props["sub"]).toBe("Online");
    expect(first.props["value"]).toBe("Trusted");
    const second = byTestID(tree, "bot-computers-node-node-2");
    expect(second.props["value"]).toBe("Asks first");
    expect(second.props["sub"]).toBe("Last online 2026-11-11T10:00");
    act(() => (second.props["onPress"] as () => void)());
    expect(state.push).toHaveBeenCalledWith({
      pathname: "/bot-computer",
      params: { node: "node-2" },
    });
  });

  it("没有电脑：空态写安装引导", async () => {
    state.nodes = [];
    const tree = await render(<DesktopNodesScreen />);
    expect(byTestID(tree, "bot-computers-empty")).toBeDefined();
    const [group] = tree.queryAll(
      (item) => item.type === "SettingsGroup" && item.props["caption"] === "Your computers",
    );
    expect(String(group?.props["footer"])).toContain("Install Sigla for Mac");
  });
});

describe("DesktopNodeScreen（电脑详情）：远程只能收紧", () => {
  it("开关：开着时只接受「关」（二次确认后才发），往「开」拨无效；已关时整个开关不可点", async () => {
    state.nodes = [node()];
    let tree = await render(<DesktopNodeScreen />);
    const toggle = byTestID(tree, "bot-computer-enabled");
    expect(toggle.props["disabled"]).toBe(false);
    act(() => (toggle.props["onChange"] as (next: boolean) => void)(true));
    expect(state.confirm).not.toHaveBeenCalled();
    act(() => (toggle.props["onChange"] as (next: boolean) => void)(false));
    expect(writes()).toHaveLength(0);
    await confirmLast();
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/desktop-nodes/node-1/disable" });
    act(() => root?.unmount());

    state.nodes = [node({ enabled: false })];
    tree = await render(<DesktopNodeScreen />);
    expect(byTestID(tree, "bot-computer-enabled").props["disabled"]).toBe(true);
  });

  it("信任：已信任时只接受「关」，离线失败提示到电脑上关；未信任时开关不可点（打开只能在电脑上）", async () => {
    state.nodes = [node()];
    let tree = await render(<DesktopNodeScreen />);
    const toggle = byTestID(tree, "bot-computer-trust");
    act(() => (toggle.props["onChange"] as (next: boolean) => void)(true));
    expect(state.confirm).not.toHaveBeenCalled();
    act(() => (toggle.props["onChange"] as (next: boolean) => void)(false));
    expect(state.confirm.mock.calls[0]?.[0]).toMatchObject({
      title: "Turn off trust on “Studio Mac”?",
      confirmLabel: "Turn off trust",
    });
    state.untrustFails = true;
    await confirmLast();
    await vi.waitFor(() =>
      expect(state.notify).toHaveBeenCalledWith(
        "Couldn’t turn it off. If the computer is offline, turn it off there instead.",
        "error",
      ),
    );
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: "POST",
      path: "/desktop-nodes/node-1/trust",
      body: { trusted: false },
    });
    act(() => root?.unmount());

    state.nodes = [node({ trusted: false })];
    tree = await render(<DesktopNodeScreen />);
    expect(byTestID(tree, "bot-computer-trust").props["disabled"]).toBe(true);
  });

  it("审批手机只能删（确认后发）；后台命令在跑可停（不确认）；改名开 sheet；移除确认后回列表", async () => {
    state.nodes = [node()];
    const tree = await render(<DesktopNodeScreen />);
    act(() =>
      (byTestID(tree, "bot-computer-approver-remove-ap-1").props["onPress"] as () => void)(),
    );
    await confirmLast();
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      method: "DELETE",
      path: "/desktop-nodes/node-1/approvers/ap-1",
    });

    await act(async () =>
      (byTestID(tree, "bot-computer-command-stop-cmd-1").props["onPress"] as () => void)(),
    );
    await vi.waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toMatchObject({
      method: "POST",
      path: "/desktop-nodes/node-1/commands/cmd-1/stop",
    });

    act(() => (byTestID(tree, "bot-computer-rename").props["onPress"] as () => void)());
    expect(state.present).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "node-1" }));

    act(() => (byTestID(tree, "bot-computer-remove").props["onPress"] as () => void)());
    await confirmLast();
    await vi.waitFor(() => expect(state.back).toHaveBeenCalled());
    expect(writes().at(-1)).toMatchObject({ method: "DELETE", path: "/desktop-nodes/node-1" });
  });

  it("已结束的后台命令不给停止；电脑已被移除时显示说明", async () => {
    state.nodes = [
      node({
        commands: [
          {
            commandId: "cmd-2",
            botId: "b1",
            summary: "npm run build",
            state: "exited",
            startedAt: "2026-11-11T10:00:00.000Z",
            endedAt: "2026-11-11T10:05:00.000Z",
            exitCode: 0,
            killedReason: null,
          },
        ] as unknown as DesktopNodeView["commands"],
      }),
    ];
    let tree = await render(<DesktopNodeScreen />);
    expect(byTestID(tree, "bot-computer-command-cmd-2").props["control"]).toBeUndefined();
    expect(byTestID(tree, "bot-computer-command-cmd-2").props["sub"]).toBe(
      "Finished after 5 min · exit code 0",
    );
    act(() => root?.unmount());
    state.nodes = [];
    tree = await render(<DesktopNodeScreen />);
    expect(byTestID(tree, "bot-computer-gone")).toBeDefined();
  });
});
