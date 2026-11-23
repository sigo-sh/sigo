// New / Edit bot sheet（SIGLA-1682，稿 `mobile-bot-sheet-form` / `mobile-bot-detail-sheet-edit`）：导航栏 Cancel / Create（Done），
// 名字空置灰；新建只问名字和样子（头像选择器展开、无任务描述）；编辑态保留任务描述与折叠的头像选择器，底部 Delete bot 先过确认。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotView } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { BotFormSheet } from "./BotFormSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });

const mocks = vi.hoisted(() => ({
  created: vi.fn(),
  confirmDelete: vi.fn(),
  onDone: vi.fn(),
  onCancel: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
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
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#fff" }),
}));

vi.mock("./useConfirmDeleteBot", () => ({
  useConfirmDeleteBot: () => ({ confirmDelete: mocks.confirmDelete, isDeleting: false }),
}));
vi.mock("./BotAvatarPicker", () => ({ BotAvatarPicker: "BotAvatarPicker" }));

vi.mock("../../BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Icon: "Ionicons",
    Card: passthrough("Card"),
    Field: "Field",
    FieldError: passthrough("FieldError"),
    Button: "Button",
    SettingsRow: "SettingsRow",
    SheetHeader: "SheetHeader",
    SheetScrollView: passthrough("SheetScrollView"),
    sheetBodyListMaxHeight: (height: number) => height + 1,
    TextareaField: "TextareaField",
  };
});

function bot(overrides: Partial<BotView> = {}): BotView {
  return {
    botId: "b1",
    name: "Morning Brief",
    instructions: "Prices first.",
    templateKey: null,
    lastMessageAt: null,
    lastMessagePreview: null,
    unread: false,
    avatar: { shape: "bell", color: "amber" },
    notificationsMuted: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as BotView;
}

/** 线上形状的 bot（时间戳是 ISO 串）。 */
const wireBot = (overrides: Record<string, unknown> = {}) => ({
  ...bot(),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：建 / 改 bot 的请求落在路由表里，入参在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "POST /bots": (request) => {
      mocks.created(request.body);
      return { bot: wireBot({ botId: "new" }) };
    },
    "PATCH /bots/:botId": (request) => ({ bot: wireBot({ botId: request.params["botId"] ?? "" }) }),
  },
});
let restoreFetch: () => void = () => undefined;

function render(props: { bot?: BotView } = {}) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  act(() =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
          ]}
        >
          <BotFormSheet
            session={SESSION}
            {...(props.bot === undefined ? {} : { bot: props.bot })}
            onDone={mocks.onDone}
            onCancel={mocks.onCancel}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer.container;
}

function one(container: TestInstance, predicate: (node: TestInstance) => boolean): TestInstance {
  const matches = container.queryAll(predicate);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

const byTestID = (container: TestInstance, testID: string) =>
  container.queryAll((node) => node.props["testID"] === testID);

const header = (container: TestInstance) =>
  one(container, (node) => node.type === "SheetHeader").props as {
    title: string;
    cancel: { label: string; onPress: () => void };
    done: { label: string; onPress: () => void };
    doneDisabled: boolean;
  };

function typeName(container: TestInstance, value: string) {
  const field = one(container, (node) => node.type === "Field");
  act(() => (field.props["onChangeText"] as (v: string) => void)(value));
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

describe("BotFormSheet · 导航栏", () => {
  it("新建：Cancel / New bot / Create；名字空（含纯空格）置灰，填了才可点", () => {
    const container = render();
    expect(header(container)).toMatchObject({
      title: "New bot",
      cancel: { label: "Cancel" },
      done: { label: "Create" },
      doneDisabled: true,
    });
    typeName(container, "   ");
    expect(header(container).doneDisabled).toBe(true);
    typeName(container, "Alpha");
    expect(header(container).doneDisabled).toBe(false);
  });

  it("Create ⇒ 建 bot（名字去首尾空格），建好以新 id 恰好交回一次结局", async () => {
    const container = render();
    typeName(container, "  Alpha ");
    await act(async () => header(container).done.onPress());
    await vi.waitFor(() => expect(mocks.onDone).toHaveBeenCalledOnce());
    expect(mocks.created).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Alpha", instructions: "" }),
    );
    expect(mocks.onDone).toHaveBeenCalledOnce();
    expect(mocks.onDone).toHaveBeenCalledWith({ kind: "saved", botId: "new" });
    expect(mocks.onCancel).not.toHaveBeenCalled();
  });

  it("编辑：标题 Edit bot、确认 Done，Cancel 只取消（不存、不交结局）", () => {
    const container = render({ bot: bot() });
    const h = header(container);
    expect(h).toMatchObject({ title: "Edit bot", done: { label: "Done" }, doneDisabled: false });
    act(() => h.cancel.onPress());
    expect(mocks.onCancel).toHaveBeenCalledOnce();
    expect(fake.calls).toHaveLength(0);
    expect(mocks.onDone).not.toHaveBeenCalled();
  });
});

describe("BotFormSheet · 新建只问名字和样子（SIGLA-1955）", () => {
  it("没有模板条，也没有任务描述；给一行去对话里说的提示，形状与颜色直接展开", () => {
    const container = render();
    expect(byTestID(container, "bot-form-template-morning_brief")).toHaveLength(0);
    expect(byTestID(container, "bot-form-see-all")).toHaveLength(0);
    expect(byTestID(container, "bot-form-instructions")).toHaveLength(0);
    expect(byTestID(container, "bot-form-change-look")).toHaveLength(0);
    expect(byTestID(container, "bot-form-hint")).toHaveLength(1);
    expect(container.queryAll((node) => node.type === "BotAvatarPicker")).toHaveLength(1);
  });
});

describe("BotFormSheet · 编辑态", () => {
  it("保留任务描述；头像选择器同样直接展开，没有 Change look", () => {
    const container = render({ bot: bot() });
    expect(byTestID(container, "bot-form-instructions")).toHaveLength(1);
    expect(byTestID(container, "bot-form-change-look")).toHaveLength(0);
    expect(container.queryAll((node) => node.type === "BotAvatarPicker")).toHaveLength(1);
  });
});

describe("BotFormSheet · 删除", () => {
  it("编辑态 Delete bot 行（红字）先过确认", () => {
    const target = bot();
    const container = render({ bot: target });
    const row = one(container, (node) => node.props["testID"] === "bot-form-delete");
    expect(row.props["destructive"]).toBe(true);
    act(() => (row.props["onPress"] as () => void)());
    expect(mocks.confirmDelete).toHaveBeenCalledWith(target, expect.any(Function));
    expect(mocks.onDone).not.toHaveBeenCalled();
    const [, onDeleted] = mocks.confirmDelete.mock.calls[0] as [unknown, () => void];
    act(() => onDeleted());
    expect(mocks.onDone).toHaveBeenCalledWith({ kind: "deleted" });
  });

  it("新建态没有删除行", () => {
    expect(byTestID(render(), "bot-form-delete")).toHaveLength(0);
  });
});
