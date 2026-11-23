// 某个 bot 对某个连接的级别（SIGLA-2391，ADR-0295 §4）：connector 没有写 tool 时只给 Off / Read；有写 tool 三档，缺写 scope 时点 Write
// 走增量授权（SIGLA-2394，ADR-0290 §4）。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { connectorsRuntimeSlot, type ConnectionView } from "@sigla/connectors";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ConnectionGrantScreen } from "./ConnectionGrantScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  connection: undefined as unknown,
  upgrade: vi.fn(),
}));

vi.mock("react-native", () => ({ ScrollView: "ScrollView" }));
const push = vi.fn();
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ connection: "c1", bot: "b1" }),
  useRouter: () => ({ push }),
}));
vi.mock("@lingui/react", () => {
  const translate = (message: { message?: string; id?: string } | string) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#000" }),
}));
const SESSION = createTestBotOwnerSession({ userId: "u1" });
vi.mock("../useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));
vi.mock("../useConnectionWriteUpgrade", () => ({
  useConnectionWriteUpgrade: () => ({
    phase: { kind: "idle" },
    busy: false,
    upgrading: null,
    failure: null,
    upgrade: mocks.upgrade,
  }),
}));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Header: "Header",
    Icon: "Icon",
    LoadingPanel: "LoadingPanel",
    Screen: passthrough("Screen"),
    SettingsGroup: passthrough("SettingsGroup"),
    SettingsRow: "SettingsRow",
    Spinner: "Spinner",
    FieldError: "FieldError",
  };
});

function connection(overrides: Partial<ConnectionView>): ConnectionView {
  return {
    connectionId: "c1",
    connectorId: "google_calendar",
    title: "Google Calendar",
    alias: "trader",
    externalAccount: "trader@example.com",
    status: "active",
    builtin: false,
    writable: false,
    needsNoTrainingModel: false,
    writeAuthorized: false,
    grants: [{ botId: "b1", level: "read", writeMode: "ask" }],
    files: null,
    ...overrides,
  };
}

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：连接与 bot 列表走路由表，设授予的请求入参在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "GET /bots": () => ({
      bots: [
        {
          botId: "b1",
          name: "Scout",
          instructions: "",
          templateKey: null,
          lastMessageAt: null,
          lastMessagePreview: null,
          unread: false,
          avatar: { shape: "bell", color: "amber" },
          notificationsMuted: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    }),
    "GET /connections": () => ({ connections: [mocks.connection] }),
    "PUT /connections/:connectionId/grants/:botId": () => ({ connection: mocks.connection }),
  },
});
let restoreFetch: () => void = () => undefined;
const grants = () => fake.calls.filter((call) => call.method === "PUT");

/** 渲染并等连接 / bot 列表落定。 */
async function mount(): Promise<TestInstance> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
            bindRuntime(connectorsRuntimeSlot, fake.runtime),
          ]}
        >
          <ConnectionGrantScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return renderer.container;
}

async function options(): Promise<string[]> {
  return (await mount())
    .queryAll((node: TestInstance) =>
      String(node.props["testID"] ?? "").startsWith("bot-connection-grant-"),
    )
    .map((node: TestInstance) => String(node.props["testID"]))
    .filter((id) => id !== "bot-connection-grant-screen");
}

beforeEach(() => {
  mocks.upgrade.mockReset();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
});
afterEach(() => restoreFetch());

async function press(testID: string): Promise<void> {
  const [row] = (await mount()).queryAll((node: TestInstance) => node.props["testID"] === testID);
  if (row === undefined) throw new Error(`no ${testID}`);
  await act(async () => (row.props["onPress"] as () => void)());
}

describe("ConnectionGrantScreen", () => {
  it("connector 没有写 tool：只给 Off / Read", async () => {
    mocks.connection = connection({ writable: false });
    expect(await options()).toEqual(["bot-connection-grant-off", "bot-connection-grant-read"]);
  });

  it("有写 tool（HL）：Off / Read / Write", async () => {
    mocks.connection = connection({
      connectionId: "c1",
      connectorId: "hl",
      builtin: true,
      writable: true,
    });
    expect(await options()).toEqual([
      "bot-connection-grant-off",
      "bot-connection-grant-read",
      "bot-connection-grant-write",
    ]);
  });

  it("连接缺写 scope：点 Write 走增量授权，不直接 PUT（SIGLA-2394）", async () => {
    mocks.connection = connection({ writable: true, writeAuthorized: false });
    await press("bot-connection-grant-write");
    expect(mocks.upgrade).toHaveBeenCalledWith("google_calendar", "c1", "b1");
    expect(grants()).toHaveLength(0);
  });

  it("写 scope 已够：点 Write 直接设授予", async () => {
    mocks.connection = connection({ writable: true, writeAuthorized: true });
    await press("bot-connection-grant-write");
    expect(mocks.upgrade).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(grants()).toHaveLength(1));
    expect(grants()[0]).toMatchObject({
      path: "/connections/c1/grants/b1",
      body: { level: "write" },
    });
  });

  it("需要不训练数据的模型（SIGLA-2397，ADR-0299 §5 第 4 条）：授予 Read 以上才提示，点进模型设置；Off 不提示", async () => {
    mocks.connection = connection({ needsNoTrainingModel: true });
    expect(await options()).toContain("bot-connection-grant-no-training");
    await press("bot-connection-grant-no-training");
    expect(push).toHaveBeenCalledWith("/bot-models");
    mocks.connection = connection({
      needsNoTrainingModel: true,
      grants: [{ botId: "b1", level: "off", writeMode: "ask" }],
    });
    expect(await options()).not.toContain("bot-connection-grant-no-training");
  });

  it("Own writes（SIGLA-2395）：只在非内置连接的 Write 下出 Ask / Auto；点 Auto 设确认方式", async () => {
    mocks.connection = connection({ writable: true, writeAuthorized: true });
    expect(await writeModes()).toEqual([]);
    mocks.connection = connection({
      writable: true,
      writeAuthorized: true,
      grants: [{ botId: "b1", level: "write", writeMode: "ask" }],
    });
    expect(await writeModes()).toEqual([
      "bot-connection-write-mode-ask",
      "bot-connection-write-mode-auto_own",
    ]);
    await press("bot-connection-write-mode-auto_own");
    await vi.waitFor(() => expect(grants()).toHaveLength(1));
    expect(grants()[0]).toMatchObject({
      path: "/connections/c1/grants/b1",
      body: { level: "write", writeMode: "auto_own" },
    });
    // HL 没有确认方式
    mocks.connection = connection({
      connectorId: "hl",
      builtin: true,
      writable: true,
      grants: [{ botId: "b1", level: "write", writeMode: "ask" }],
    });
    expect(await writeModes()).toEqual([]);
  });
});

async function writeModes(): Promise<string[]> {
  return (await mount())
    .queryAll((node: TestInstance) =>
      String(node.props["testID"] ?? "").startsWith("bot-connection-write-mode-"),
    )
    .map((node: TestInstance) => String(node.props["testID"]));
}
