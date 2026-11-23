import { act } from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, expect, it, vi } from "vitest";

import { NotificationRuntime } from "./NotificationRuntime";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({
  flush: vi.fn().mockResolvedValue(undefined),
  snapshot: {
    loaded: true,
    installationId: "install",
    subscriptions: [] as { walletAddress: string; kind: string }[],
    revocations: [],
  },
  active: true,
  identity: { status: "unauthenticated" } as { status: string; address?: string },
  stop: vi.fn().mockResolvedValue(undefined),
  sync: vi.fn().mockResolvedValue(undefined),
  push: vi.fn(),
  navigate: vi.fn(),
  lastResponse: null as unknown,
  activeUserId: undefined as string | undefined,
}));
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ _: (message: { message: string }) => message.message }),
}));
vi.mock("expo-router", () => ({
  useRootNavigationState: () => ({ key: "root" }),
  useRouter: () => ({ push: mocks.push, navigate: mocks.navigate }),
}));
vi.mock("expo-notifications", () => ({
  addNotificationReceivedListener: () => ({ remove: vi.fn() }),
  addNotificationResponseReceivedListener: () => ({ remove: vi.fn() }),
  addPushTokenListener: () => ({ remove: vi.fn() }),
  clearLastNotificationResponseAsync: vi.fn().mockResolvedValue(undefined),
  getLastNotificationResponseAsync: () => Promise.resolve(mocks.lastResponse),
}));
vi.mock("../auth/readIdentityContext", () => ({
  useReadIdentity: () => mocks.identity,
}));
vi.mock("../feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../i18n/localeStore", () => ({ useMobileLocaleStore: () => "en-US" }));
vi.mock("../navigation/appForeground", () => ({ useIsAppActive: () => mocks.active }));
vi.mock("./notificationStorage", () => ({
  notificationInstallation: {
    load: vi.fn().mockResolvedValue(undefined),
    getSnapshot: () => mocks.snapshot,
  },
}));
vi.mock("./useNotificationSettings", () => ({
  useNotificationInstallation: () => mocks.snapshot,
}));
vi.mock("./registerNotifications", () => ({
  flushNotificationRevocations: mocks.flush,
  syncPushDevice: mocks.sync,
  pruneInactiveSubscriptions: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./nativeNotifications", () => ({
  nativePushEnabled: () => true,
  stopPushSubscriptions: mocks.stop,
  getNotificationToken: vi.fn().mockResolvedValue("ExpoPushToken[test]"),
  ensureDmChannels: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../auth/useActiveSavedAccount", () => ({ useActiveSavedAccount: () => undefined }));
vi.mock("../user-session/useUserSession", () => ({
  useUserSession: () => ({
    session: mocks.activeUserId === undefined ? null : { userId: mocks.activeUserId },
  }),
}));
vi.mock("./useDmPushAutoSubscribe", () => ({ useDmPushAutoSubscribe: () => undefined }));
vi.mock("./dmNotificationCenter", () => ({
  dismissDmNotifications: vi.fn().mockResolvedValue(undefined),
  setAppBadge: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  onlineManager.setOnline(true);
});

it("失败的撤订在恢复联网后重试；后台和卸载后不再触发", async () => {
  onlineManager.setOnline(false);
  mocks.active = true;
  mocks.flush.mockClear();
  mocks.flush
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(new Error("offline"));
  const client = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always", retryDelay: 0 } },
  });
  const root = createRoot();
  const render = () =>
    root.render(
      <QueryClientProvider client={client}>
        <NotificationRuntime />
      </QueryClientProvider>,
    );
  try {
    await act(async () => render());
    await act(async () => {
      await vi.waitFor(() => expect(mocks.flush).toHaveBeenCalledTimes(2));
    });
    await act(async () => onlineManager.setOnline(true));
    expect(mocks.flush).toHaveBeenCalledTimes(3);
    mocks.active = false;
    await act(async () => render());
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    expect(mocks.flush).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
  onlineManager.setOnline(false);
  onlineManager.setOnline(true);
  expect(mocks.flush).toHaveBeenCalledTimes(3);
});

it("切换活跃账户不撤订：两个账户的订阅都留着，只做 token 同步", async () => {
  mocks.flush.mockReset().mockResolvedValue(undefined);
  mocks.stop.mockClear();
  mocks.sync.mockClear();
  mocks.active = true;
  mocks.snapshot = {
    ...mocks.snapshot,
    subscriptions: [
      { walletAddress: "0xaaa", kind: "fills" },
      { walletAddress: "0xbbb", kind: "bot" },
    ],
  };
  mocks.identity = { status: "authenticated", address: "0xAAA" };
  const client = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always", retryDelay: 0 } },
  });
  const root = createRoot();
  const render = () =>
    root.render(
      <QueryClientProvider client={client}>
        <NotificationRuntime />
      </QueryClientProvider>,
    );
  try {
    await act(async () => render());
    await act(async () => {
      await vi.waitFor(() => expect(mocks.sync).toHaveBeenCalled());
    });
    mocks.identity = { status: "authenticated", address: "0xBBB" };
    await act(async () => render());
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(2));
    });
    expect(mocks.stop).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

it("点开当前账户的私信推送：直接进那条会话；别的账户的先进 Chats 由 u 切账户（SIGLA-2143）", async () => {
  const conversationId = "dm_" + "c".repeat(52);
  const data = {
    v: 1,
    kind: "dm",
    u: "user-me",
    conversationId,
    peer: "user-peer",
    intentId: `dm:${conversationId}:1`,
  };
  mocks.identity = { status: "authenticated", address: "0xAAA" };
  mocks.activeUserId = "user-me";
  mocks.push.mockClear();
  mocks.navigate.mockClear();
  const client = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always", retryDelay: 0 } },
  });
  const root = createRoot();
  try {
    mocks.lastResponse = { notification: { request: { content: { data } } } };
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <NotificationRuntime />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await vi.waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith({
          pathname: "/messages/[userId]",
          params: { userId: "user-peer" },
        }),
      );
    });
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
  const other = createRoot();
  try {
    mocks.activeUserId = "user-other";
    mocks.lastResponse = {
      notification: {
        request: { content: { data: { ...data, intentId: `dm:${conversationId}:2` } } },
      },
    };
    await act(async () =>
      other.render(
        <QueryClientProvider client={client}>
          <NotificationRuntime />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await vi.waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith({
          pathname: "/(tabs)/bot",
          params: { u: "user-me" },
        }),
      );
    });
  } finally {
    await act(async () => other.unmount());
    client.clear();
    mocks.lastResponse = null;
  }
});

it("点开群提及推送：直达那个群并带上消息序号定位（SIGLA-2293）", async () => {
  const data = {
    v: 1,
    kind: "group_mention",
    u: "user-me",
    groupId: "grp_01M73S0TB13BPB3FB6439319NA",
    channelId: "ch_01M73S0TB13BPB3FB6439319NB",
    seq: 29,
    intentId: "group_mention:grp_01M73S0TB13BPB3FB6439319NA:01M73VCVQ80FCVA4S9NFV68G3G",
  };
  mocks.identity = { status: "authenticated", address: "0xAAA" };
  mocks.activeUserId = "user-me";
  mocks.push.mockClear();
  const client = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always", retryDelay: 0 } },
  });
  const root = createRoot();
  try {
    mocks.lastResponse = { notification: { request: { content: { data } } } };
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <NotificationRuntime />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await vi.waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith({
          pathname: "/groups/[groupId]",
          params: {
            groupId: "grp_01M73S0TB13BPB3FB6439319NA",
            channel: "ch_01M73S0TB13BPB3FB6439319NB",
            seq: "29",
          },
        }),
      );
    });
  } finally {
    await act(async () => root.unmount());
    client.clear();
    mocks.lastResponse = null;
  }
});
