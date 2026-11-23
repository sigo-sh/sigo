// Routine sheet（SIGLA-1684，稿 `mobile-bot-routines-sheet-form` / `-sheet-edit`）：导航栏 Cancel / New routine / Add（编辑 Done），
// 名字 + 任务都非空才可点；开关不在表单里（列表行内直接生效）——新建恒开，编辑不碰 enabled；编辑态 Delete routine 先过确认。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { connectorsRuntimeSlot } from "@sigla/connectors";
import { routinesRuntimeSlot, type RoutineView } from "@sigla/routines";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotRoutineFormSheet } from "./BotRoutineFormSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  confirmDelete: vi.fn(),
  onDone: vi.fn(),
  onCancel: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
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
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-GB" } }) };
});
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ data: true, display: true }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("./useConfirmDeleteRoutine", () => ({
  useConfirmDeleteRoutine: () => ({ confirmDelete: mocks.confirmDelete, isDeleting: false }),
}));
vi.mock("./ConditionFields", () => ({ ConditionFields: "ConditionFields" }));
vi.mock("./DesktopNodeGroup", () => ({ DesktopNodeGroup: "DesktopNodeGroup" }));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Callout: passthrough("Callout"),
    Card: passthrough("Card"),
    Field: "Field",
    FieldError: passthrough("FieldError"),
    SettingsGroup: passthrough("SettingsGroup"),
    SettingsRow: "SettingsRow",
    SheetHeader: "SheetHeader",
    SheetScrollView: passthrough("SheetScrollView"),
    TextareaField: "TextareaField",
    TimePicker: "TimePicker",
    Toggle: "Toggle",
  };
});

const ROUTINE: RoutineView = {
  routineId: "r1",
  botId: "b1",
  name: "Daily morning brief",
  task: "Summarize BTC",
  trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
  modelSlot: "chat",
  enabled: false,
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

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：建 / 改 Routine 的请求落在路由表里，入参在 `fake.calls` 断言；连接 / 目录没摆路由（永不落定 = 空）。
const fake = createTestBotRuntime({
  routes: {
    "POST /bots/:botId/routines": { routine: ROUTINE },
    "PATCH /bots/:botId/routines/:routineId": { routine: ROUTINE },
    // 「允许自动下单」住执行环境（SIG-91）：bot 存好后再写这里
    "PUT /routine-grants/:routineId": () =>
      grantFails ? testBotResponse(403, { error: "PHONE_REQUIRED" }) : { grant: null },
    "POST /routine-grants/:routineId/close": { closed: true },
  },
});
let restoreFetch: () => void = () => undefined;
/** 执行环境拒写授权（例如非手机会话 403）：Routine 已在 bot 建好。 */
let grantFails = false;
const isGrant = (call: { readonly path: string }) => call.path.startsWith("/routine-grants/");
const writes = () =>
  fake.calls.filter(
    (call) => (call.method === "POST" || call.method === "PATCH") && !isGrant(call),
  );
const grantWrites = () => fake.calls.filter(isGrant);

function render(routine?: RoutineView) {
  const renderer = createRoot();
  act(() =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(routinesRuntimeSlot, fake.runtime),
            bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
            bindRuntime(connectorsRuntimeSlot, fake.runtime),
          ]}
        >
          <BotRoutineFormSheet
            session={SESSION}
            botId="b1"
            {...(routine === undefined ? {} : { routine })}
            onDone={mocks.onDone}
            onCancel={mocks.onCancel}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  const byTestID = (id: string): TestInstance => {
    const [node] = renderer.container.queryAll((n) => n.props.testID === id);
    if (node === undefined) throw new Error(`missing ${id}`);
    return node;
  };
  const header = () =>
    renderer.container.queryAll((n) => n.type === "SheetHeader")[0]!.props as Props;
  const scroll = () =>
    renderer.container.queryAll((n) => n.type === "SheetScrollView")[0]!.props as Props;
  return { byTestID, header, scroll };
}

function type(node: TestInstance, text: string) {
  act(() => (node.props as { onChangeText: (value: string) => void }).onChangeText(text));
}

beforeEach(() => {
  vi.clearAllMocks();
  grantFails = false;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("新建", () => {
  it("名字和任务都非空才可点 Add", () => {
    const { byTestID, header } = render();
    expect(header()).toMatchObject({ title: "New routine", doneDisabled: true });
    expect((header().done as Props).label).toBe("Add");
    type(byTestID("bot-routine-form-name"), "Brief");
    expect(header().doneDisabled).toBe(true);
    type(byTestID("bot-routine-form-task"), "   ");
    expect(header().doneDisabled).toBe(true);
    type(byTestID("bot-routine-form-task"), "Summarize BTC");
    expect(header().doneDisabled).toBe(false);
  });

  it("Add 提交开着的 Routine，建好恰好确认一次", async () => {
    const { byTestID, header } = render();
    type(byTestID("bot-routine-form-name"), " Brief ");
    type(byTestID("bot-routine-form-task"), "Summarize BTC");
    act(() => ((header().done as Props).onPress as () => void)());
    await vi.waitFor(() => expect(mocks.onDone).toHaveBeenCalledOnce());
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: "POST",
      path: "/bots/b1/routines",
      body: expect.objectContaining({
        name: "Brief",
        task: "Summarize BTC",
        modelSlot: "chat",
        enabled: true,
        trigger: expect.objectContaining({ type: "schedule", cadence: "daily" }),
      }),
    });
    expect(mocks.onDone).toHaveBeenCalledOnce();
    expect(mocks.onCancel).not.toHaveBeenCalled();
  });

  it("large 档：根 flex-1 撑满，滚动区 underHeader（无 content 档 maxHeight 封顶）", () => {
    const { scroll, byTestID } = render();
    expect(byTestID("bot-routine-form-sheet").props.className).toContain("flex-1");
    expect(scroll().style).toBeUndefined();
    expect(scroll().underHeader).toBe(true);
  });

  it("Cancel 只取消，不提交", () => {
    const { header } = render();
    act(() => ((header().cancel as Props).onPress as () => void)());
    expect(mocks.onCancel).toHaveBeenCalledOnce();
    expect(writes()).toHaveLength(0);
    expect(mocks.onDone).not.toHaveBeenCalled();
  });
});

describe("编辑", () => {
  it("Done 只提交改了的字段形状，不碰开关", async () => {
    const { byTestID, header } = render(ROUTINE);
    expect(header()).toMatchObject({ title: "Edit routine", doneDisabled: false });
    expect((header().done as Props).label).toBe("Done");
    type(byTestID("bot-routine-form-name"), "Evening brief");
    act(() => ((header().done as Props).onPress as () => void)());
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      method: "PATCH",
      path: "/bots/b1/routines/r1",
      body: {
        name: "Evening brief",
        task: "Summarize BTC",
        modelSlot: "chat",
      },
    });
    // 表单带着自动下单（关）：bot 存好后在执行环境里关
    await vi.waitFor(() => expect(grantWrites()).toHaveLength(1));
    expect(grantWrites()[0]).toMatchObject({ method: "POST", path: "/routine-grants/r1/close" });
  });

  it("task 来自读过第三方文本的对话（SIGLA-2027）：出说明；可信的不出", () => {
    expect(() => render(ROUTINE).byTestID("bot-routine-form-task-untrusted")).toThrow();
    const note = render({ ...ROUTINE, taskUntrusted: true }).byTestID(
      "bot-routine-form-task-untrusted",
    );
    expect((note.props as Props).title).toBe(
      "This task came from a chat that read third-party text",
    );
  });

  it("Delete routine 先过确认，删掉后确认关闭", () => {
    const { byTestID } = render(ROUTINE);
    act(() => (byTestID("bot-routine-form-delete").props as { onPress: () => void }).onPress());
    expect(mocks.confirmDelete).toHaveBeenCalledWith(ROUTINE, expect.any(Function));
    const [, onDeleted] = mocks.confirmDelete.mock.calls[0] as [unknown, () => void];
    expect(mocks.onDone).not.toHaveBeenCalled();
    act(() => onDeleted());
    expect(mocks.onDone).toHaveBeenCalledOnce();
  });
});

describe("允许自动下单（SIGLA-1835）", () => {
  // Toggle 挂在 SettingsRow 的 control 槽里（行是宿主元素，不渲染槽位）：从行的 props 取
  const toggle = (row: TestInstance, on: boolean) =>
    act(() =>
      (
        row.props as { control: { props: { onChange: (value: boolean) => void } } }
      ).control.props.onChange(on),
    );

  it("新建：缺省关、提交 null；打开后预算必填且在界内，提交规范化预算", async () => {
    const { byTestID, header } = render();
    type(byTestID("bot-routine-form-name"), "DCA");
    type(byTestID("bot-routine-form-task"), "Buy BTC");
    toggle(byTestID("bot-routine-form-auto-trade"), true);
    expect(header().doneDisabled).toBe(true);
    type(byTestID("bot-routine-form-auto-trade-budget"), "5");
    expect(header().doneDisabled).toBe(true);
    expect(byTestID("bot-routine-form-auto-trade-error")).toBeDefined();
    type(byTestID("bot-routine-form-auto-trade-budget"), "250.50");
    expect(header().doneDisabled).toBe(false);
    act(() => ((header().done as Props).onPress as () => void)());
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    // 自动下单不进 bot 请求体；预算写执行环境
    expect(writes()[0]?.body).not.toHaveProperty("autoTrade");
    expect(writes()[0]?.body).not.toHaveProperty("autoTradeIntent");
    await vi.waitFor(() => expect(grantWrites()).toHaveLength(1));
    expect(grantWrites()[0]).toMatchObject({
      method: "PUT",
      path: `/routine-grants/${ROUTINE.routineId}`,
      body: { budgetUsd: "250.5" },
    });
  });

  it("新建时授权写失败：Routine 已建好，表单照常收起（不留着让人重复建），提示自动下单没开", async () => {
    grantFails = true;
    const { byTestID, header } = render();
    type(byTestID("bot-routine-form-name"), "DCA");
    type(byTestID("bot-routine-form-task"), "Buy BTC");
    toggle(byTestID("bot-routine-form-auto-trade"), true);
    type(byTestID("bot-routine-form-auto-trade-budget"), "250");
    act(() => ((header().done as Props).onPress as () => void)());
    await vi.waitFor(() => expect(mocks.onDone).toHaveBeenCalledOnce());
    expect(writes()).toHaveLength(1);
    expect(grantWrites()).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledOnce();
    expect(mocks.notify.mock.calls[0]?.[1]).toBe("warning");
  });

  it("编辑已开的 Routine：回读预算；关掉提交 null", async () => {
    const routine: RoutineView = {
      ...ROUTINE,
      autoTrade: {
        budgetUsd: "500",
        spentUsd: "120",
        remainingUsd: "380",
        exhausted: false,
        since: "2026-10-30T00:00:00.000Z",
      },
    };
    const { byTestID, header } = render(routine);
    expect(byTestID("bot-routine-form-auto-trade-budget").props).toMatchObject({ value: "500" });
    toggle(byTestID("bot-routine-form-auto-trade"), false);
    act(() => ((header().done as Props).onPress as () => void)());
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.body).not.toHaveProperty("autoTradeIntent");
    await vi.waitFor(() => expect(grantWrites()).toHaveLength(1));
    expect(grantWrites()[0]).toMatchObject({ method: "POST", path: "/routine-grants/r1/close" });
  });
});
