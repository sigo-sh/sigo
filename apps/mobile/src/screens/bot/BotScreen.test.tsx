import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, useMessageFocus, type BotAccess, type BotMessageFocus } from "@sigla/bot";
import { clearPendingBotIntent, setPendingBotIntent, settleMessageFocus } from "@sigla/bot/shell";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createTestSocialRuntime } from "@sigla/social/testing";

import { BotScreen } from "./BotScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const USER = "f8b15865-0000-4000-8000-000000000001";
const BOT = "01923a7b-0000-7000-8000-00000000000a";
const ADDRESS = "0x68ca000000000000000000000000000000000e03";
const OTHER_USER = "f8b15865-0000-4000-8000-000000000002";
const OTHER_ADDRESS = "0x9893000000000000000000000000000000000d6a";
const MSG = "4f0c2a8e-0000-4000-8000-0000000000aa";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string | undefined>,
  setParams: vi.fn(),
  push: vi.fn(),
  router: {} as { setParams: unknown; push: unknown },
  branch: { kind: "authed", address: "" } as { kind: string; address?: string },
  account: undefined as { address: string; source: { kind: string } } | undefined,
  session: undefined as { userId: string } | null | undefined,
  signIn: vi.fn(),
  reveal: vi.fn(),
  sessionFailed: false,
  signedOutNotice: null as "expired" | "compromised" | null,
  retrySession: vi.fn(),
  access: undefined as BotAccess | "error" | undefined,
  presentForm: vi.fn(),
  others: [] as { address: string; source: { kind: string }; nickname?: string }[],
  subscriptions: [] as { userId: string; walletAddress: string; kind: string }[],
  gate: { kind: "open" } as { kind: string },
  switchTo: vi.fn(),
  revoke: vi.fn(),
  notify: vi.fn(),
}));

mocks.router = { setParams: mocks.setParams, push: mocks.push };

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// NewMessageSheet 的找人搜索会把 expo-constants / Expo runtime 带进 import 链；这里连 sheet 一起替身，
// 本文件只验 BotScreen 的装配与导航（sheet 本体归 verify-mobile 截图）。
vi.mock("expo-constants", () => ({ default: { easConfig: { projectId: "test-project" } } }));
vi.mock("../messages/NewMessageSheet", () => ({ NewMessageSheet: "NewMessageSheet" }));
vi.mock("../messages/DmMuteSheet", () => ({ DmMuteSheet: "DmMuteSheet" }));
vi.mock("../../platform/conversation/useChatsBadgeSync", () => ({
  useChatsBadgeSync: () => undefined,
}));
// 稳定引用：深链 effect 依赖 router / t，真 hook 落定会多触发几轮渲染，引用不稳会让它重复执行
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
  const lingui = { _: translate };
  return { useLingui: () => lingui };
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => mocks.params,
  useRouter: () => mocks.router,
}));
vi.mock("../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../platform/navigation/ScreenErrorBoundary", () => ({
  ScreenErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/auth/AuthGate", () => ({ useAuthGateBranch: () => mocks.branch }));
vi.mock("../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({
    accounts: [...(mocks.account === undefined ? [] : [mocks.account]), ...mocks.others],
    activeAddress: mocks.account?.address,
  }),
}));
vi.mock("../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { gate: () => mocks.gate, switchTo: mocks.switchTo },
  useAccountSwitchState: () => ({ phase: "idle" }),
}));
vi.mock("../../platform/notifications/useNotificationSettings", () => ({
  useNotificationInstallation: () => ({ loaded: true, subscriptions: mocks.subscriptions }),
}));
vi.mock("../../platform/notifications/registerNotifications", () => ({
  stopAndRevoke: mocks.revoke,
}));
vi.mock("../settings/account/useAccountDisplayName", () => ({
  useAccountDisplayName: () => (account: { nickname?: string }) => account.nickname ?? "Wallet",
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../platform/user-session/useUserSession", () => ({
  useUserSession: (account: unknown) => ({
    session: account === undefined ? null : mocks.session,
    nativeLoginAvailability: "ready",
    sessionFailed: mocks.sessionFailed,
    signedOutNotice: mocks.signedOutNotice,
    retrySession: mocks.retrySession,
    signIn: mocks.signIn,
    isSigningIn: false,
  }),
}));

// 表单 sheet 归本屏（ADR-0233，SIGLA-1916）：这里只验「呈现了什么主体 + 按结局接什么导航」，sheet 生命周期由底座测试钉。
vi.mock("./chat/editor/BotFormSheetHost", () => ({ BotFormSheetHost: "BotFormSheetHost" }));
vi.mock("./chat/editor/useBotFormSheet", () => ({
  useBotFormSheet: () => ({ controller: {}, subject: null, present: mocks.presentForm }),
}));
// 访客首页（懒登录门）与登录后补执行各有自己的测试；这里只验挂的是谁、补执行时列表先不画。
vi.mock("./BotGuestHome", () => ({ BotGuestHome: "BotGuestHome" }));
// 视图件只断言挂的是谁 + 关键 props（各态文案由 verify-mobile 截图取证）。
vi.mock("./BotTabViews", () => ({
  BotAccessErrorView: "BotAccessErrorView",
  BotListSkeleton: "BotListSkeleton",
  BotListView: "BotListView",
  BotLoadingView: "BotLoadingView",
  BotPausedView: "BotPausedView",
  BotSignInView: "BotSignInView",
  BotTabScroll: ({ children }: { children: ReactNode }) => children,
  BotUnavailableView: "BotUnavailableView",
}));
vi.mock("./BotTopBar", () => ({ BotTopBar: "BotTopBar" }));
const sheet = vi.hoisted(() => ({
  present: vi.fn().mockResolvedValue({ status: "cancelled" }),
  confirm: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("../../ui", () => ({
  Screen: "Screen",
  Sheet: ({ children }: { children: ReactNode }) => children,
  useSheet: () => sheet,
  useSheetWith: () => ({ controller: sheet, subject: null, present: sheet.present }),
}));
vi.mock("../../platform/launch-curtain/launchCurtain", () => ({
  revealApp: mocks.reveal,
  revealAppAfterSettle: mocks.reveal,
}));

// 真 hook 跑在假 apps/bot / 假私信收件箱上（ADR-0323 §5）：进入判定走 `/me`（没摆 = 还在读）；bot 列表端点没摆（列表本体是替身）。
const fake = createTestBotRuntime({
  routes: {
    "GET /me": () => {
      const access = mocks.access;
      if (access === undefined) return new Promise<never>(() => undefined);
      if (access === "error" || access.status === "session_invalid") return testBotResponse(401);
      if (access.status === "paused") return { status: "paused" };
      return {
        status: "ok",
        owner: {
          status: access.ownerStatus,
          purgeAt: access.purgeAt,
          keyFailures: access.keyFailures,
          modelAccess: access.keyFailures === null ? "hosted" : "byok",
        },
      };
    },
  },
});
let restoreFetch: () => void = () => undefined;

/** 收件箱 WS 一连上就回一帧空 reset；每次渲染一份新的（连接器按用户缓存、引用计数）。 */
const newSocial = () =>
  createTestSocialRuntime({
    dm: {
      inbox: {
        open: (_since, sink) => {
          sink.onConnected(true);
          sink.onFrame({ type: "sigla_inbox_sync", mode: "reset", rev: 1, entries: [] });
          return { close: () => undefined, request: () => new Promise<never>(() => undefined) };
        },
      },
    },
  });

async function render(): Promise<Root> {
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
            bindRuntime(socialRuntimeSlot, newSocial()),
          ]}
        >
          <BotScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 等 `/me` 与 React Query 落定
  await act(async () => {
    for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return renderer;
}

/** 取走真定位 store 里这个 bot 挂着的定位（经 `useMessageFocus` 读，与线程屏同一读口），取后清掉免得串到下一例。 */
function takePendingFocus(botId: string): BotMessageFocus | null {
  let pending: BotMessageFocus | null = null;
  function Probe() {
    pending = useMessageFocus(botId);
    return null;
  }
  const root = createRoot();
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  if (pending !== null) settleMessageFocus(pending);
  return pending;
}

function mounted(renderer: Root, type: string) {
  return renderer.container.queryAll((element) => element.type === type);
}

beforeEach(() => {
  vi.clearAllMocks();
  restoreFetch = fake.installFetch();
  mocks.params = {};
  // 真路由清参数后，下一轮渲染读到的就是空参数（深链只处理一次）
  mocks.setParams.mockImplementation(() => {
    mocks.params = {};
  });
  mocks.branch = { kind: "authed", address: ADDRESS };
  mocks.account = { address: ADDRESS, source: { kind: "localSeed" } };
  mocks.session = createTestBotOwnerSession({ userId: USER });
  mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: null };
  mocks.others = [];
  mocks.subscriptions = [];
  mocks.gate = { kind: "open" };
  mocks.switchTo.mockResolvedValue(undefined);
  mocks.revoke.mockResolvedValue(undefined);
});

afterEach(() => {
  restoreFetch();
  takePendingFocus(BOT);
});

describe("BotScreen 五态（SIGLA-1623）", () => {
  it("未登录 ⇒ 访客首页（输入框 + 模板示例，发送时才登录，SIGLA-1953）", async () => {
    mocks.branch = { kind: "guest" };
    mocks.account = undefined;
    const renderer = await render();
    expect(mounted(renderer, "BotGuestHome")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("可签钱包没有会话 ⇒ 使用当前钱包继续", async () => {
    mocks.session = null;
    mocks.access = undefined;
    mocks.signIn.mockResolvedValue(undefined);
    const renderer = await render();
    const [signIn] = mounted(renderer, "BotSignInView");
    expect(signIn?.props.address).toBe(ADDRESS);
    await act(async () => (signIn?.props as { onSignIn: () => void }).onSignIn());
    expect(mocks.signIn).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("会话闲置过期 ⇒ 登录态带过期提示原因，不自动发起登录（SIGLA-2066）", async () => {
    mocks.session = null;
    mocks.access = undefined;
    mocks.signedOutNotice = "expired";
    const renderer = await render();
    const [signIn] = mounted(renderer, "BotSignInView");
    expect(signIn?.props.notice).toBe("expired");
    expect(mocks.signIn).not.toHaveBeenCalled();
    mocks.signedOutNotice = null;
    await act(async () => renderer.unmount());
  });

  it("读本机会话失败 ⇒ 错误屏，重试走会话恢复而不是重拉 /me", async () => {
    mocks.session = undefined;
    mocks.sessionFailed = true;
    const renderer = await render();
    const [error] = mounted(renderer, "BotAccessErrorView");
    expect(error?.props.sessionFailed).toBe(true);
    await act(async () => (error?.props as { onRetry: () => void }).onRetry());
    expect(mocks.retrySession).toHaveBeenCalledOnce();
    mocks.sessionFailed = false;
    await act(async () => renderer.unmount());
  });

  it("启动幕布：态确定就收（ADR-0240）；还在读本机不收", async () => {
    mocks.session = undefined;
    mocks.reveal.mockClear();
    let renderer = await render();
    expect(mocks.reveal).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());

    mocks.session = createTestBotOwnerSession({ userId: USER });
    mocks.access = { status: "paused" };
    renderer = await render();
    expect(mocks.reveal).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("维护中 ⇒ 对应屏体，顶栏只有标题", async () => {
    mocks.access = { status: "paused" };
    const renderer = await render();
    expect(mounted(renderer, "BotPausedView")).toHaveLength(1);
    expect(mounted(renderer, "BotTopBar")[0]?.props).toEqual({});
    await act(async () => renderer.unmount());
  });

  it("没有自带 key（托管模型，ADR-0239 §9）⇒ 直接是 bot 列表，不出「连接你的模型」门；顶栏照常有新建", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: null };
    const renderer = await render();
    const [list] = mounted(renderer, "BotListView");
    expect(list?.props.keyFailures).toBeNull();
    expect(mounted(renderer, "BotTopBar")[0]?.props).toHaveProperty("onNewBot");
    await act(async () => renderer.unmount());
  });

  it("登录后补执行访客的发送 / 模板中 ⇒ 列表先不画（不闪空态）", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: null };
    // 真补执行 hook：摆一条待补发的意图，bot 列表端点没摆 ⇒ 列表一直没到，停在补执行中
    setPendingBotIntent({ kind: "send", text: "hi" });
    const renderer = await render();
    expect(mounted(renderer, "BotListView")).toHaveLength(0);
    expect(mounted(renderer, "BotListSkeleton")).toHaveLength(1);
    clearPendingBotIntent();
    await act(async () => renderer.unmount());
  });

  it("对话态 ⇒ bot 列表（点一行进对话）；顶栏右 + 弹动作菜单（SIGLA-1955）", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    const renderer = await render();
    const [list] = mounted(renderer, "BotListView");
    await act(async () => (list?.props as { onOpenBot: (id: string) => void }).onOpenBot(BOT));
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/bot-chat", params: { bot: BOT } });
    const [bar] = mounted(renderer, "BotTopBar");
    const { onNewBot, onBrowseTemplates, onScan } = bar?.props as {
      onNewBot: () => void;
      onBrowseTemplates: () => void;
      onScan: () => void;
    };
    mocks.presentForm.mockResolvedValueOnce({
      status: "confirmed",
      value: { kind: "saved", botId: "fresh" },
    });
    await act(async () => onNewBot());
    expect(mocks.presentForm).toHaveBeenCalledOnce();
    expect(mocks.presentForm).toHaveBeenCalledWith({
      session: expect.objectContaining({ userId: USER }),
    });
    // 建好的 bot 在表单原生关闭完成后才进它的对话
    expect(mocks.push).toHaveBeenLastCalledWith({
      pathname: "/bot-chat",
      params: { bot: "fresh" },
    });
    expect(mounted(renderer, "BotFormSheetHost")).toHaveLength(1);
    // 菜单另两项：模板页 / 扫码页
    await act(async () => onBrowseTemplates());
    expect(mocks.push).toHaveBeenLastCalledWith("/bot-templates");
    await act(async () => onScan());
    expect(mocks.push).toHaveBeenLastCalledWith("/scan");
    await act(async () => renderer.unmount());
  });

  it("「+」的 New message / New group 共用同一只 sheet，建群直接以建群表单态打开（SIGLA-2355）", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    const renderer = await render();
    const [bar] = mounted(renderer, "BotTopBar");
    const { onNewMessage, onNewGroup } = bar?.props as {
      onNewMessage: () => void;
      onNewGroup: () => void;
    };

    await act(async () => onNewMessage());
    expect(sheet.present).toHaveBeenCalledTimes(1);
    const [people] = mounted(renderer, "NewMessageSheet");
    expect(people?.props.step).toBe("people");

    await act(async () => onNewGroup());
    expect(sheet.present).toHaveBeenCalledTimes(2);
    const [group] = mounted(renderer, "NewMessageSheet");
    expect(group?.props.step).toBe("group");
    await act(async () => renderer.unmount());
  });

  it("新建表单：取消 / 被谢绝不接任何后续", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    const renderer = await render();
    const [bar] = mounted(renderer, "BotTopBar");
    const { onNewBot } = bar?.props as { onNewBot: () => void };
    for (const status of ["cancelled", "declined"] as const) {
      mocks.presentForm.mockResolvedValueOnce({ status });
      await act(async () => onNewBot());
    }
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("列表行 Edit bot ⇒ 本屏同一只表单 sheet 呈现该 bot；存好留在列表", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    const renderer = await render();
    const [list] = mounted(renderer, "BotListView");
    const target = { botId: BOT, name: "Alpha" };
    mocks.presentForm.mockResolvedValueOnce({
      status: "confirmed",
      value: { kind: "saved", botId: BOT },
    });
    await act(async () => (list?.props as { onEditBot: (bot: unknown) => void }).onEditBot(target));
    expect(mocks.presentForm).toHaveBeenCalledWith({
      session: expect.objectContaining({ userId: USER }),
      bot: target,
    });
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

describe("BotScreen 深链 ?u=&bot=&m=（SIGLA-1623 决策 6）", () => {
  it("对话态 ⇒ 登记待定位消息、清参数并进这个 bot 的对话", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    mocks.params = { u: USER, bot: BOT, m: MSG };
    const renderer = await render();
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/bot-chat", params: { bot: BOT } });
    expect(takePendingFocus(BOT)).toEqual({ botId: BOT, messageId: MSG });
    expect(mocks.setParams).toHaveBeenCalledWith({ u: undefined, bot: undefined, m: undefined });
    await act(async () => renderer.unmount());
  });

  it("to=delegation ⇒ 先垫 Bot 设置、再进 Bot › Trading 续期（SIGLA-2072）", async () => {
    mocks.access = { status: "ok", ownerStatus: "active", purgeAt: null, keyFailures: [] };
    mocks.params = { u: USER, to: "delegation" };
    const renderer = await render();
    expect(mocks.push.mock.calls.map(([target]) => target)).toEqual([
      "/bot-settings",
      "/bot-trading",
    ]);
    await act(async () => renderer.unmount());
  });

  it("没有自带 key ⇒ 同样进这个 bot 的对话（托管模型）", async () => {
    mocks.params = { u: USER, bot: BOT, m: MSG };
    const renderer = await render();
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/bot-chat", params: { bot: BOT } });
    expect(takePendingFocus(BOT)).toEqual({ botId: BOT, messageId: MSG });
    await act(async () => renderer.unmount());
  });

  it("目标账户在本机、不是当前账户 ⇒ 不弹确认框直接切换并提示「已切换到 <账户名>」，参数留给切换后处理", async () => {
    mocks.others = [{ address: OTHER_ADDRESS, source: { kind: "localSeed" }, nickname: "Trading" }];
    mocks.subscriptions = [{ userId: OTHER_USER, walletAddress: OTHER_ADDRESS, kind: "bot" }];
    mocks.params = { u: OTHER_USER, bot: BOT, m: MSG };
    const renderer = await render();
    expect(mocks.switchTo).toHaveBeenCalledWith(OTHER_ADDRESS, { stopChaseSessions: false });
    expect(mocks.notify).toHaveBeenCalledWith("Switched to Trading", "info");
    expect(mocks.setParams).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("有在途写动作 / Chase ⇒ 不自动切，提示一句并清参数", async () => {
    mocks.others = [{ address: OTHER_ADDRESS, source: { kind: "localSeed" } }];
    mocks.subscriptions = [{ userId: OTHER_USER, walletAddress: OTHER_ADDRESS, kind: "bot" }];
    mocks.gate = { kind: "confirmStopChase" };
    mocks.params = { u: OTHER_USER, bot: BOT, m: MSG };
    const renderer = await render();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(mocks.setParams).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("目标账户已不在本机 ⇒ 用管理凭据撤订该 user_id 并清参数（落 Bot 首页）", async () => {
    mocks.subscriptions = [{ userId: OTHER_USER, walletAddress: OTHER_ADDRESS, kind: "bot" }];
    mocks.params = { u: OTHER_USER, bot: BOT, m: MSG };
    const renderer = await render();
    expect(mocks.revoke).toHaveBeenCalledOnce();
    const [predicate] = mocks.revoke.mock.calls[0] as [(item: { userId: string }) => boolean];
    expect(predicate({ userId: OTHER_USER })).toBe(true);
    expect(predicate({ userId: USER })).toBe(false);
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(mocks.setParams).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("所有者未定（等签名）⇒ 参数留着；未登录 ⇒ 只清参数", async () => {
    mocks.params = { bot: BOT };
    mocks.session = null;
    let renderer = await render();
    expect(mocks.setParams).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());

    mocks.branch = { kind: "guest" };
    mocks.account = undefined;
    renderer = await render();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.setParams).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
