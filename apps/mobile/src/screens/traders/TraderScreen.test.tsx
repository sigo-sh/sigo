// SIGLA-2102 交易员页：地址反查跳转、匿名页头、分享/更多、非法地址、空态占位。
// 只替换外部数据源与原生视图：反查走真 `usePublicUserByAddress`（替身 source），榜单走真 `useLeaderboard`
// （fake leaderboard runtime），收藏走真 `watchedTradersStore`；首笔时间由用例直接给。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { leaderboardRuntimeSlot, type LeaderboardPerformance } from "@sigla/leaderboard";
import { createTestLeaderboardRuntime, LeaderboardRow } from "@sigla/leaderboard/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { userRuntimeSlot, type PublicUserProfile, type PublicUserSource } from "@sigla/users";
import {
  createTestPublicUserSource,
  createTestUserRuntime,
  watchedTradersStore,
} from "@sigla/users/testing";

import { TraderScreen } from "./TraderScreen";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  address: "0x3b58a1d9000000000000000000000000000000a1",
  // 真 `usePublicUserByAddress` 读的 source（替身 API：地址 → 公开用户 / null / Error）。
  source: null as PublicUserSource | null,
  /** 首笔成交时间：undefined = 读在路上，null = 无成交（fake perps runtime 的 `userFillsByTime` 按它回）。 */
  firstFillAt: undefined as number | null | undefined,
  network: "testnet",
  copy: vi.fn(async () => true),
  share: vi.fn(async () => ({ action: "sharedAction" })),
  notify: vi.fn(),
  tradingSection: [] as Record<string, unknown>[],
  back: vi.fn(),
  selfAddress: undefined as string | undefined,
  switched: false,
  leave: undefined as (() => void) | undefined,
  profileEntry: true,
  /** 本人形态的设名入口读真 `useUserSession`：假会话按它摆 `sessionPresent`。 */
  sessionPresent: true,
}));

vi.mock("../../boot/platformRuntime", () => ({
  platformRuntime: { network: { getCurrentNetwork: () => mocks.network } },
}));
vi.mock("../../platform/auth/AuthGate", () => ({
  useAuthedAddress: () => mocks.selfAddress,
}));
vi.mock("../../platform/users/useLeaveOnWalletSwitch", () => ({
  useLeaveOnWalletSwitch: (onLeave: () => void) => {
    mocks.leave = onLeave;
    return mocks.switched;
  },
}));
vi.mock("../../platform/users/useUserProfileEntryAvailable", () => ({
  useUserProfileEntryAvailable: () => mocks.profileEntry,
}));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ visible: true }),
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../platform/users/publicUserSource", () => ({
  publicUserSource: () => mocks.source,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "fg", mutedForeground: "muted" }),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  Share: { share: mocks.share },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.copy }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push, back: mocks.back }),
  useLocalSearchParams: () => ({ address: mocks.address }),
}));
vi.mock("../bot/useBotOwnerSession", () => ({
  useBotOwnerSession: () => createTestBotOwnerSession({ userId: "u1" }),
}));
vi.mock("../users/UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
vi.mock("../leaderboard/LeaderboardRows", () => ({
  LeaderboardRankBadge: ({ rank }: { rank: number }) => createElement("RankBadge", { rank }),
}));
vi.mock("../users/profile/ProfileTradingSection", () => ({
  ProfileTradingSection: (props: Record<string, unknown>) => {
    mocks.tradingSection.push(props);
    return createElement("ProfileTradingSection", props);
  },
}));
vi.mock("../../ui", () => {
  const passthrough = (name: string) =>
    function Mock({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) {
      return createElement(name, props, children as ReactNode);
    };
  return {
    Screen: passthrough("Screen"),
    Header: ({ right, ...props }: Record<string, unknown>) =>
      createElement("Header", props, right as ReactNode),
    Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
      createElement("Button", props, createElement("Text", null, children as ReactNode)),
    LoadingPanel: passthrough("LoadingPanel"),
    StatePanel: passthrough("StatePanel"),
    Icon: passthrough("Icon"),
    ActionMenu: ({ children, onAction, actions, ...props }: Record<string, unknown>) =>
      createElement("ActionMenu", { ...props, onAction, actions }, children as ReactNode),
    useCopy: () => ({ copy: vi.fn(), isCopied: () => false }),
  };
});
vi.mock("@lingui/react", () => {
  const translate = (
    message: string | { message?: string; id?: string },
    values?: Record<string, unknown>,
  ) => {
    const text = typeof message === "string" ? message : (message.message ?? message.id ?? "");
    return values === undefined
      ? text
      : text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
  };
  return {
    useLingui: () => ({
      _: translate,
      t: translate,
      i18n: {
        _: translate,
        locale: "en-US",
        date: (date: Date) => date.toISOString().slice(0, 7).replace("-", " "),
      },
    }),
  };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 真 `useBots` 跑在假 apps/bot 上（ADR-0323 §5）：所有者只有一个 bot（线上 JSON，时间戳是 ISO 串）。
const botFake = createTestBotRuntime({
  routes: {
    "GET /bots": {
      bots: [
        {
          botId: "bot-a",
          name: "Bot A",
          instructions: "",
          templateKey: null,
          notificationsMuted: false,
          lastMessageAt: null,
          lastMessagePreview: null,
          unread: false,
          avatar: { shape: "bell", color: "amber" },
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
  },
});
let restoreFetch: () => void = () => undefined;

const ADDRESS = mocks.address;
const cleanups: (() => void)[] = [];

const PUBLIC_USER: PublicUserProfile = {
  userId: "user-a",
  username: "alice",
  displayName: null,
  avatar: { kind: "preset", id: "default" },
  bio: null,
  joinedAt: "2026-01-05T00:00:00Z",
  followerCount: 0,
  followingCount: 0,
};

function leaderboardRow(address: string, displayName: string | null): LeaderboardRow {
  const perf: LeaderboardPerformance = {
    pnl: new BigNumber(100),
    roi: new BigNumber(0.1),
    volume: new BigNumber(1000),
  };
  return new LeaderboardRow({
    sourceIndex: 0,
    address: address as Address,
    displayName,
    accountValue: new BigNumber(1000),
    performances: { day: perf, week: perf, month: perf, allTime: perf },
  });
}

/** 真 `useFirstFillAt` 读 HL `userFillsByTime`：按摆设回首笔成交 / 空页 / 永不落定。 */
function firstFillRuntime(firstFillAt: number | null | undefined) {
  return createTestPerpsRuntime({
    info: {
      userFillsByTime: () =>
        firstFillAt === undefined
          ? new Promise(() => undefined)
          : firstFillAt === null
            ? []
            : [{ time: firstFillAt }],
    },
  });
}

/** `rows` 不给 = 榜单读永远在路上；反查与榜单读落定 + React Query 的 setTimeout(0) 通知各让一拍。 */
async function render(rows?: readonly LeaderboardRow[]) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(leaderboardRuntimeSlot, createTestLeaderboardRuntime({ rows })),
            bindRuntime(perpsRuntimeSlot, firstFillRuntime(mocks.firstFillAt)),
            bindRuntime(botRuntimeSlot, botFake.runtime),
            bindRuntime(
              userRuntimeSlot,
              createTestUserRuntime({ snapshot: { sessionPresent: mocks.sessionPresent } }),
            ),
          ]}
        >
          <TraderScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  for (let tick = 0; tick < 2; tick += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  cleanups.push(() => act(() => renderer.unmount()));
  const byId = (id: string) => renderer.container.queryAll((node) => node.props.testID === id)[0];
  const byType = (type: string) => renderer.container.queryAll((node) => node.type === type)[0];
  return { renderer, byId, byType };
}

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.push.mockReset();
  mocks.copy.mockClear();
  mocks.share.mockClear();
  mocks.notify.mockClear();
  mocks.address = ADDRESS;
  mocks.source = createTestPublicUserSource();
  mocks.firstFillAt = undefined;
  mocks.network = "testnet";
  mocks.tradingSection = [];
  mocks.back.mockReset();
  mocks.selfAddress = undefined;
  mocks.switched = false;
  mocks.leave = undefined;
  mocks.profileEntry = true;
  mocks.sessionPresent = true;
  watchedTradersStore.setState({ keys: [] });
  restoreFetch = botFake.installFetch();
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  restoreFetch();
});

it("公开用户地址 replace 到个人主页，不渲染匿名页", async () => {
  mocks.source = createTestPublicUserSource({ addresses: { [ADDRESS]: PUBLIC_USER } });
  const { byId } = await render();
  expect(mocks.replace).toHaveBeenCalledWith({
    pathname: "/users/[userId]",
    params: { userId: "user-a" },
  });
  expect(byId("trader-screen")).toBeUndefined();
});

it("匿名地址：Leaderboard 名作标题，Not on Sigla、排名徽章与首笔成交月份", async () => {
  mocks.firstFillAt = Date.UTC(2024, 2, 1);
  const { byId, byType } = await render([leaderboardRow(ADDRESS, "Whale Fund")]);
  expect(byId("trader-name")?.props.children).toBe("Whale Fund");
  expect(byId("trader-not-on-sigla")).toBeDefined();
  expect(byId("trader-copy-address")).toBeDefined();
  expect(byType("RankBadge")?.props.rank).toBe(1);
  expect(byId("trader-first-trade")?.props.children).toMatch(/^First trade /);
  expect(mocks.tradingSection[0]).toMatchObject({
    address: ADDRESS,
    isSelf: false,
    emptyVariant: "address",
  });
});

it("未上 Leaderboard 的地址用短地址作标题；没有成交记录时不显示首笔时间", async () => {
  mocks.firstFillAt = null;
  const { byId } = await render([]);
  expect(byId("trader-name")?.props.children).toBe("0x3b58…00a1");
  expect(byId("trader-rank")).toBeUndefined();
  expect(byId("trader-first-trade")).toBeUndefined();
});

it("匿名地址可以收藏交易员：Watch / Watching 切换", async () => {
  const { byId } = await render();
  const button = byId("trader-watch")!;
  expect(button.props.children.props.children).toBe("Watch");
  expect(button.props.variant).toBe("primary");
  expect(button.props.accessibilityLabel).toBe("Watch this trader");
  act(() => button.props.onPress());
  // 真收藏 store：按下即收藏该地址（键 = 小写完整地址），按钮同屏翻成 Watching。
  expect(watchedTradersStore.getState().keys).toEqual([ADDRESS]);
  expect(byId("trader-watch")!.props.children.props.children).toBe("Watching");

  const watched = (await render()).byId("trader-watch")!;
  expect(watched.props.children.props.children).toBe("Watching");
  expect(watched.props.variant).toBe("secondary");
  expect(watched.props.accessibilityLabel).toBe("Remove from watched traders");
});

it("匿名地址可以问 Bot：地址卡随对话带过去（没有 userId）", async () => {
  const { byId } = await render();
  const ask = byId("trader-ask-bot")!;
  expect(ask.props.accessibilityLabel).toBe("Ask Bot about this trader");
  act(() => ask.props.onPress());
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/bot-chat",
    params: {
      bot: "bot-a",
      draft: "Analyze this trader’s trading style and current positions",
      traderAddress: ADDRESS,
    },
  });
});

it("非法地址进链接错误页，不发反查", async () => {
  mocks.address = "0x9893";
  const { byId } = await render();
  expect(byId("trader-link-error")).toBeDefined();
  expect(mocks.replace).not.toHaveBeenCalled();
});

it("分享与更多菜单只暴露 /traders/<address> 链接", async () => {
  const { byId } = await render();
  act(() => byId("trader-share")!.props.onPress());
  expect(mocks.share).toHaveBeenCalledWith({
    url: "https://testnet.sigla.pro/traders/0x3b58a1d9000000000000000000000000000000a1",
  });
  const menu = byId("trader-more")!;
  expect(menu.props.actions.map((action: { key: string }) => action.key)).toEqual(["copy"]);
  act(() => menu.props.onAction("copy"));
  expect(mocks.copy).toHaveBeenCalledWith(
    "https://testnet.sigla.pro/traders/0x3b58a1d9000000000000000000000000000000a1",
  );
});

it("mainnet 分享主站链接", async () => {
  mocks.network = "mainnet";
  const { byId } = await render();
  act(() => byId("trader-share")!.props.onPress());
  expect(mocks.share).toHaveBeenCalledWith({
    url: "https://sigla.pro/traders/0x3b58a1d9000000000000000000000000000000a1",
  });
});

it("反查失败按匿名地址展示，不把错误伪装成身份", async () => {
  mocks.source = createTestPublicUserSource({
    addresses: { [ADDRESS]: new Error("lookup failed") },
  });
  const { byId } = await render();
  expect(byId("trader-screen")).toBeDefined();
  expect(byId("trader-not-on-sigla")).toBeDefined();
  expect(mocks.replace).not.toHaveBeenCalled();
});

describe("本人形态（页面地址 = 当前账户地址）", () => {
  it("不出问 Bot / 收藏 / Not on Sigla，标题 My Profile，交易区按本人渲染", async () => {
    mocks.selfAddress = ADDRESS.toUpperCase().replace("0X", "0x");
    const { byId, byType } = await render();
    expect(byId("trader-ask-bot")).toBeUndefined();
    expect(byId("trader-watch")).toBeUndefined();
    expect(byId("trader-not-on-sigla")).toBeUndefined();
    expect(byId("trader-copy-address")).toBeDefined();
    expect(byType("Header")?.props.title).toBe("My Profile");
    expect(mocks.tradingSection[0]).toMatchObject({ address: ADDRESS, isSelf: true });
    (mocks.tradingSection[0]?.onChatWithBot as () => void)();
    expect(mocks.push).toHaveBeenCalledWith("/(tabs)/bot");
  });

  it("未设名：有会话直接进设名页", async () => {
    mocks.selfAddress = ADDRESS;
    const { byId } = await render();
    byId("trader-setup-username")!.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/profile/username",
      params: { returnTo: "previous" },
    });
  });

  it("未设名：没会话先进 /users/me 走登录", async () => {
    mocks.selfAddress = ADDRESS;
    mocks.sessionPresent = false;
    const { byId } = await render();
    byId("trader-setup-username")!.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith("/users/me");
  });

  it("个人资料能力不可用（mainnet / Android）时不出设名入口", async () => {
    mocks.selfAddress = ADDRESS;
    mocks.profileEntry = false;
    const { byId } = await render();
    expect(byId("trader-setup-username")).toBeUndefined();
  });

  it("以本人身份进来：切账户即退出；他人页切账户不动", async () => {
    mocks.selfAddress = ADDRESS;
    await render();
    expect(mocks.leave).toBe(mocks.back);

    mocks.selfAddress = "0x9999999999999999999999999999999999999999";
    await render();
    mocks.leave?.();
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it("切账户后先撤掉旧身份投影，不渲染页面", async () => {
    mocks.selfAddress = ADDRESS;
    mocks.switched = true;
    const { byId } = await render();
    expect(byId("trader-screen")).toBeUndefined();
  });
});
