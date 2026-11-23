// Routines 列表（SIGLA-1684，稿 `mobile-bot-routines`，iOS 闹钟形态）：右上 + 开新建 sheet；行尾开关直接 PATCH `{ enabled }`；
// 点行开编辑 sheet；左滑删除先过确认；空态 action 开新建 sheet。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { executionTargetRuntimeSlot } from "@sigla/execution-target";
import { routinesRuntimeSlot, type RoutineView } from "@sigla/routines";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotRoutinesScreen } from "./BotRoutinesScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });

const mocks = vi.hoisted(() => ({
  routines: [] as RoutineView[],
  nodes: [] as { nodeId: string; name: string }[],
  confirmDelete: vi.fn(),
  present: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  subject: null as unknown,
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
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
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-GB" } }),
    Trans: (props: {
      message?: string;
      id?: string;
      values?: Record<string, string>;
      children?: ReactNode;
    }) => createElement("Trans", null, translate(props) || props.children),
  };
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ bot: "b1" }),
  useRouter: () => ({ back: vi.fn() }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
vi.mock("./useConfirmDeleteRoutine", () => ({
  useConfirmDeleteRoutine: () => ({ confirmDelete: mocks.confirmDelete, isDeleting: false }),
}));
vi.mock("./BotRoutineFormSheet", () => ({ BotRoutineFormSheet: "BotRoutineFormSheet" }));
// 表单 sheet 归本屏（ADR-0233，SIGLA-1916）：只验呈现的主体与 body 接线，生命周期由底座测试钉。
vi.mock("../useOwnerSessionSheet", () => ({
  useOwnerSessionSheet: () => ({
    controller: { present: vi.fn(), confirm: mocks.confirm, cancel: mocks.cancel },
    subject: mocks.subject,
    present: mocks.present,
  }),
}));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Card: passthrough("Card"),
    EmptyState: "EmptyState",
    Header: ({ right }: { right?: ReactNode }) => right ?? null,
    Icon: passthrough("Icon"),
    IconButton: "IconButton",
    LoadingPanel: "LoadingPanel",
    Screen: passthrough("Screen"),
    StatePanel: "StatePanel",
    SwipeActions: passthrough("SwipeActions"),
    Toggle: "Toggle",
    Sheet: passthrough("Sheet"),
  };
});

const ROUTINE: RoutineView = {
  routineId: "r1",
  botId: "b1",
  name: "Daily morning brief",
  task: "Summarize BTC",
  trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
  modelSlot: "chat",
  enabled: true,
  blocker: null,
  nextFireAt: null,
  lastRun: null,
  lastCheckedAt: null,
  lastError: null,
  checkUnavailable: false,
  autoTrade: null,
  autoTradeUnavailable: false,
  taskUntrusted: false,
  desktopNodeId: null,
  webhook: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
};

type Props = Record<string, unknown>;

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：Routine 列表 / 电脑列表是路由返回的线上 JSON；开关 PATCH 在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "GET /bots/:botId/routines": () => ({ routines: mocks.routines }),
    "GET /desktop-nodes": () => ({
      nodes: mocks.nodes.map((node) => ({
        ...node,
        enabled: true,
        online: true,
        lastSeenAt: null,
        disabledRemotely: false,
        trusted: false,
        approvers: [],
        commands: [],
        activity: [],
      })),
    }),
    "PATCH /bots/:botId/routines/:routineId": () => ({ routine: ROUTINE }),
  },
});
let restoreFetch: () => void = () => undefined;

let container: TestInstance | undefined;

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={client}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(routinesRuntimeSlot, fake.runtime),
            bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
            bindRuntime(executionTargetRuntimeSlot, fake.runtime),
          ]}
        >
          <BotRoutinesScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 等 Routine 列表与电脑列表都落定
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(
      client
        .getQueryCache()
        .getAll()
        .filter((query) => query.state.status === "success"),
    ).toHaveLength(2);
  });
  container = renderer.container;
  return (id: string): TestInstance => {
    const [node] = renderer.container.queryAll((n) => n.props.testID === id);
    if (node === undefined) throw new Error(`missing ${id}`);
    return node;
  };
}

/** 最近一次呈现请求的主体。 */
function presented() {
  const [subject] = mocks.present.mock.calls.at(-1) as [Props];
  return subject;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.routines = [ROUTINE];
  mocks.nodes = [];
  mocks.subject = null;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("有 Routine", () => {
  it("行尾开关直接 PATCH `{ enabled }`", async () => {
    const byTestID = await render();
    act(() =>
      (byTestID("bot-routine-toggle-r1").props as { onChange: (v: boolean) => void }).onChange(
        false,
      ),
    );
    await vi.waitFor(() =>
      expect(fake.calls.filter((call) => call.method === "PATCH")).toHaveLength(1),
    );
    expect(fake.calls.find((call) => call.method === "PATCH")).toMatchObject({
      path: "/bots/b1/routines/r1",
      body: { enabled: false },
    });
  });

  it("绑定的电脑：行标 Uses <名字>；已移除转警示（SIGLA-2265）", async () => {
    mocks.nodes = [{ nodeId: "n1", name: "MacBook Air" }];
    mocks.routines = [{ ...ROUTINE, desktopNodeId: "n1" }];
    let byTestID = await render();
    const bound = byTestID("bot-routine-computer-r1");
    const [trans] = bound.queryAll((n) => n.type === "Trans");
    const text = trans?.props.children;
    expect(Array.isArray(text) ? text.join("") : String(text)).toBe("Uses MacBook Air");
    mocks.nodes = [];
    byTestID = await render();
    expect(byTestID("bot-routine-computer-r1").queryAll((n) => n.type === "Trans")).toHaveLength(0);
  });

  it("点行开编辑 sheet（带这条 Routine）", async () => {
    const byTestID = await render();
    act(() => (byTestID("bot-routine-row-r1").props as { onPress: () => void }).onPress());
    expect(presented()).toMatchObject({ session: SESSION, botId: "b1", routine: ROUTINE });
  });

  it("在场主体渲染进本屏的 large sheet：存好 / 删掉 ⇒ 确认，Cancel ⇒ 取消", async () => {
    mocks.subject = { session: SESSION, botId: "b1", routine: ROUTINE };
    await render();
    const [sheet] = container!.queryAll((n) => n.type === "Sheet");
    expect(sheet?.props.size).toBe("large");
    const [body] = container!.queryAll((n) => n.type === "BotRoutineFormSheet");
    expect(body?.props).toMatchObject({ botId: "b1", routine: ROUTINE });
    act(() => (body!.props as { onDone: () => void }).onDone());
    expect(mocks.confirm).toHaveBeenCalledOnce();
    act(() => (body!.props as { onCancel: () => void }).onCancel());
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });

  it("左滑删除先过确认", async () => {
    const byTestID = await render();
    const actions = byTestID("bot-routine-swipe-r1").props.actions as {
      key: string;
      onPress: () => void;
    }[];
    act(() => actions.find((action) => action.key === "delete")!.onPress());
    expect(mocks.confirmDelete).toHaveBeenCalledWith(ROUTINE);
  });

  it("右上 + 开新建 sheet", async () => {
    const byTestID = await render();
    act(() => (byTestID("bot-routines-new").props as { onPress: () => void }).onPress());
    expect(presented()).toEqual({ session: SESSION, botId: "b1" });
  });
});

it("空态 action 开新建 sheet", async () => {
  mocks.routines = [];
  const byTestID = await render();
  const action = byTestID("bot-routines-empty").props.action as { onPress: () => void };
  act(() => action.onPress());
  expect(presented()).toEqual({ session: SESSION, botId: "b1" });
});
