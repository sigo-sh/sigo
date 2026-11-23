// Bot 对话屏（SIGLA-1673）：按 `?bot=` 取 bot，四态（加载 / 读失败 / 已删 / 就绪）+ 原生导航栏（系统返回 + 头像名字胶囊，SIGLA-1697）。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotRuntime, testBotResponse } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { BotChatScreen } from "./BotChatScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BOT = "01923a7b-0000-7000-8000-00000000000a";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  params: {} as Record<string, string>,
  /** 下一次 `GET /bots` 的应答：`list` 给线上 JSON，`error` 回 500，`pending` 永不落定。 */
  listing: { kind: "list", bots: [] } as
    | { kind: "list"; bots: { botId: string; name: string }[] }
    | { kind: "error" }
    | { kind: "pending" },
}));

vi.mock("react-native", () => ({ View: "View" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id?: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id ?? ""),
  }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ bot: BOT, ...mocks.params }),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("../../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../platform/navigation/ScreenErrorBoundary", () => ({
  ScreenErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../useBotOwnerSession", async () => {
  const { createTestBotOwnerSession } = await import("@sigla/bot/testing");
  const session = createTestBotOwnerSession({ userId: "u" });
  return { useBotOwnerSession: () => session };
});
vi.mock("./BotThread", () => ({ BotThread: "BotThread" }));
vi.mock("./BotChatTitle", () => ({ BotChatTitle: "BotChatTitle" }));
vi.mock("../BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../../ui", () => ({
  Header: "Header",
  Screen: ({ children }: { children: ReactNode }) => children,
  StatePanel: "StatePanel",
  // 透明原生头盖住的高度
  useHeaderOverlap: () => 98,
}));

/** 线上形状的 bot（时间戳是 ISO 串）。 */
const wireBot = (bot: { botId: string; name: string }) => ({
  ...bot,
  instructions: "",
  templateKey: null,
  lastMessageAt: null,
  lastMessagePreview: null,
  unread: false,
  avatar: { shape: "bell", color: "amber" },
  notificationsMuted: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

// 真 `useBots` 跑在假 apps/bot 上（ADR-0323 §5）：列表端点的应答由 `mocks.listing` 决定。
const fake = createTestBotRuntime({
  routes: {
    "GET /bots": () => {
      const listing = mocks.listing;
      if (listing.kind === "pending") return new Promise<never>(() => undefined);
      if (listing.kind === "error") return testBotResponse(500, { error: "BOOM" });
      return { bots: listing.bots.map(wireBot) };
    },
  },
});
let restoreFetch: () => void = () => undefined;
let client = new QueryClient();

async function render(): Promise<Root> {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={client}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, fake.runtime),
          ]}
        >
          <BotChatScreen />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return renderer;
}

/** 等已发出的列表请求落定并让界面跟上。 */
async function settle() {
  await act(async () => {
    await vi.waitFor(() => expect(fake.calls.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

/** 换下一次列表应答并整表重拉（模拟「已有数据，再刷新」）。 */
async function refetchWith(listing: typeof mocks.listing) {
  mocks.listing = listing;
  const before = fake.calls.length;
  await act(async () => {
    void client.refetchQueries({ queryKey: ["bot-bots"] });
    await vi.waitFor(() => expect(fake.calls.length).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

function mounted(renderer: Root, type: string) {
  return renderer.container.queryAll((element) => element.type === type);
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  mocks.listing = { kind: "list", bots: [{ botId: BOT, name: "Morning Brief" }] };
  mocks.params = {};
});

afterEach(() => restoreFetch());

describe("BotChatScreen", () => {
  it("就绪：挂这个 bot 的线程，列表顶距取原生头盖住的高度", async () => {
    const renderer = await render();
    const [thread] = mounted(renderer, "BotThread");
    expect(thread?.props).toMatchObject({
      bot: { botId: BOT, name: "Morning Brief" },
      insetTop: 98,
    });
    await act(async () => renderer.unmount());
  });

  it("访客发送登录后补发（SIGLA-1953）：`draft&send=1` 交给线程预填并自动发出；只带 draft 只预填", async () => {
    mocks.params = { draft: "What moved overnight?", send: "1" };
    let renderer = await render();
    expect(mounted(renderer, "BotThread")[0]?.props).toMatchObject({
      initialDraft: "What moved overnight?",
      autoSendDraft: true,
    });
    await act(async () => renderer.unmount());

    mocks.params = { draft: "hi" };
    renderer = await render();
    expect(mounted(renderer, "BotThread")[0]?.props).toMatchObject({
      initialDraft: "hi",
      autoSendDraft: false,
    });
    await act(async () => renderer.unmount());

    mocks.params = {};
    renderer = await render();
    expect(mounted(renderer, "BotThread")[0]?.props.initialDraft).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("用它建 Routine（SIG-270，ADR-0370 §6）：只预填 task 文案 + 一次性序号，不带 skill 引用", async () => {
    mocks.params = { draft: "Run this on a schedule: Momentum Playbook", p: "abc123" };
    const renderer = await render();
    const props = mounted(renderer, "BotThread")[0]?.props as {
      initialDraft?: string;
      initialSkills?: unknown;
    };
    expect(props.initialDraft).toBe("Run this on a schedule: Momentum Playbook");
    expect(props.initialSkills).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("交易员地址卡（SIGLA-2108）：只有地址也带进首条消息（地址归一小写）；有 userId 时一并带", async () => {
    const address = "0x3b58a1d9000000000000000000000000000000a1";
    const upper = "0x3B58A1D9000000000000000000000000000000A1";
    mocks.params = { traderAddress: upper };
    let renderer = await render();
    expect(mounted(renderer, "BotThread")[0]?.props.initialAttachments).toEqual([
      { kind: "trader", address },
    ]);
    await act(async () => renderer.unmount());

    mocks.params = { traderAddress: upper, traderUserId: "u_123" };
    renderer = await render();
    expect(mounted(renderer, "BotThread")[0]?.props.initialAttachments).toEqual([
      { kind: "trader", address, userId: "u_123" },
    ]);
    await act(async () => renderer.unmount());
  });

  it("原生头：标题取 bot 名，胶囊进资料页；返回归系统，没有右键", async () => {
    const renderer = await render();
    const header = mounted(renderer, "Header")[0]?.props as {
      title: string;
      titleView: { props: { name: string; onPress: () => void } };
      right?: unknown;
    };
    expect(header.title).toBe("Morning Brief");
    expect(header.titleView.props.name).toBe("Morning Brief");
    header.titleView.props.onPress();
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/bot-detail", params: { bot: BOT } });
    expect(header.right).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("列表未到 ⇒ 加载；读失败 ⇒ 可重试；bot 已删 ⇒ 说明一句、原生头只剩系统返回", async () => {
    mocks.listing = { kind: "pending" };
    let renderer = await render();
    // 等列表时留白，不转圈（ADR-0240）
    expect(mounted(renderer, "View")[0]?.props.testID).toBe("bot-chat-loading");
    await act(async () => renderer.unmount());

    mocks.listing = { kind: "error" };
    renderer = await render();
    const [error] = mounted(renderer, "StatePanel");
    expect(error?.props.testID).toBe("bot-chat-error");
    const before = fake.calls.length;
    await act(async () => (error?.props as { onRetry: () => void }).onRetry());
    // 重试 = 整表再拉一次
    await vi.waitFor(() => expect(fake.calls.length).toBe(before + 1));
    await act(async () => renderer.unmount());

    mocks.listing = { kind: "list", bots: [] };
    renderer = await render();
    expect(mounted(renderer, "StatePanel")[0]?.props.testID).toBe("bot-chat-gone");
    const header = mounted(renderer, "Header")[0]?.props;
    expect(header?.title).toBeUndefined();
    expect(header?.titleView).toBeUndefined();
    expect(header?.right).toBeUndefined();
    expect(mounted(renderer, "BotThread")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("快照阶段（ADR-0240）：快照里有这个 bot ⇒ 直接进线程，刷新失败也不换错误页；快照里没有 ⇒ 对账完才说已不存在", async () => {
    // 列表已有数据（等价快照）后再整表重拉：重拉在途 / 失败都不换页
    const snapshot = [{ botId: BOT, name: "Risk Watch" }];
    mocks.listing = { kind: "list", bots: snapshot };
    let renderer = await render();
    await refetchWith({ kind: "pending" });
    expect(mounted(renderer, "BotThread")).toHaveLength(1);
    await act(async () => renderer.unmount());

    mocks.listing = { kind: "list", bots: snapshot };
    renderer = await render();
    await refetchWith({ kind: "error" });
    expect(mounted(renderer, "BotThread")).toHaveLength(1);
    await act(async () => renderer.unmount());

    mocks.listing = { kind: "list", bots: [] };
    renderer = await render();
    await refetchWith({ kind: "pending" });
    expect(mounted(renderer, "StatePanel")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
