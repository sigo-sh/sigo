// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";
import { botRuntimeSlot, type BotView } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { render } from "@/platform/i18n/renderWithI18n.fixture";
import {
  configureShellAdapter,
  type SystemNotifications,
} from "@/platform/shell-adapter/shellAdapter";

import { BotInAppNotices } from "./BotInAppNotices";

const toastMock = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  pathname: "/en-US/trade/ETH",
  data: [] as readonly unknown[],
}));

vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ locale: "en-US", botId: "b1" }),
  useLocation: () => ({ pathname: state.pathname }),
}));
vi.mock("./useBotTab", () => ({
  useBotTab: () => ({ state: { kind: "chat" }, session: createTestBotOwnerSession() }),
}));

// 真 `useBots` 跑在假 apps/bot 上（ADR-0323 §5）：列表 = `GET /bots`，换 `state.data` 后让查询失效重拉即「有新产出」。
const fake = createTestBotRuntime({ routes: { "GET /bots": () => ({ bots: state.data }) } });
let restoreFetch: () => void = () => undefined;

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};

const bot = (over: Partial<BotView>): BotView => ({
  botId: "b1",
  name: "Morning Brief",
  instructions: "",
  avatar: { shape: "bell", color: "amber" },
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt: "2026-10-30T08:00:00.000Z",
  lastMessagePreview: "BTC funding flipped",
  unread: false,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...over,
});
const fresh = bot({ unread: true, lastMessageAt: "2026-10-30T08:05:00.000Z" });

const install = (systemNotifications: SystemNotifications | null) =>
  configureShellAdapter({
    clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
    pairingClient: systemNotifications ? "desktop" : "web",
    agentKeyStorage,
    titleBar: null,
    systemNotifications,
    deepLinks: null,
    appUpdates: null,
    securityNotices: null,
    desktopNode: null,
    connectAuth: WEB_CONNECT_AUTH_PORT,
  });

/** 让 `GET /bots` 的应答解码并经 React Query 通知到组件（setTimeout(0) 各让一拍）。 */
const settle = async () => {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

/** 轮询选项（`refetchInterval` 之外的后台开关）：从 bot 列表查询的 observer 上读。 */
const botsPollOptions = (client: QueryClient) =>
  client
    .getQueryCache()
    .getAll()
    .find((query) => query.queryKey[0] === "bot-bots")?.observers[0]?.options;

/** 先给基线快照，再换成 `next` 触发提示（重拉 = 下一次轮询到点）。 */
const deliverNewOutput = async (next: readonly unknown[] = [fresh]) => {
  const client = new QueryClient();
  state.data = [bot({})];
  const view = render(
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
        ]}
      >
        <BotInAppNotices />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await settle();
  state.data = next;
  await act(() => client.invalidateQueries());
  await settle();
  return { view, client };
};

describe("BotInAppNotices 系统通知", () => {
  let systemNotifications: SystemNotifications & { show: Mock<SystemNotifications["show"]> };

  beforeEach(() => {
    restoreFetch = fake.installFetch();
    toastMock.mockClear();
    state.pathname = "/en-US/trade/ETH";
    systemNotifications = {
      show: vi.fn<SystemNotifications["show"]>(),
      onActivate: () => () => undefined,
      dismiss: vi.fn(),
      setBadgeCount: vi.fn(),
    };
  });

  afterEach(() => restoreFetch());

  it("桌面壳：新产出 → 发系统通知（route 指向该 bot 线程）并保留站内 toast，后台继续轮询", async () => {
    install(systemNotifications);
    const { client } = await deliverNewOutput();
    expect(systemNotifications.show).toHaveBeenCalledExactlyOnceWith({
      title: "Morning Brief",
      body: "BTC funding flipped",
      route: "/bot/b1",
    });
    expect(toastMock).toHaveBeenCalledOnce();
    expect(botsPollOptions(client)).toMatchObject({ refetchIntervalInBackground: true });
  });

  it("桌面壳：正看着该线程时仍把通知交给壳（聚焦与否由壳判断），站内 toast 不弹", async () => {
    install(systemNotifications);
    state.pathname = "/en-US/bot/b1";
    await deliverNewOutput();
    expect(systemNotifications.show).toHaveBeenCalledOnce();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("桌面壳：静音 bot 不发", async () => {
    install(systemNotifications);
    await deliverNewOutput([{ ...fresh, notificationsMuted: true }]);
    expect(systemNotifications.show).not.toHaveBeenCalled();
  });

  it("浏览器 web：只弹站内 toast，不触碰系统通知，后台不拉", async () => {
    install(null);
    const { client } = await deliverNewOutput();
    expect(toastMock).toHaveBeenCalledOnce();
    expect(systemNotifications.show).not.toHaveBeenCalled();
    expect(botsPollOptions(client)).toMatchObject({ refetchIntervalInBackground: false });
  });
});
