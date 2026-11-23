// @vitest-environment jsdom
// 连接器 + 线程 store + useBotChat（SIGLA-1897）：agent / useAgentChat 用替身，手工喂帧。
import { createElement, Fragment, Suspense, use, useLayoutEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyConversationFrame } from "@sigla/conversation-store";
import {
  useExecutionTargetThreadState,
  type ExecutionTargetThreadState,
} from "@sigla/execution-target";
import { EXECUTION_TARGET_SIDE_FRAMES } from "@sigla/execution-target/shell";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { CHAT_ATTACHMENTS_FIELD } from "../../domain/value-objects/chatAttachment";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { useBotChat, type BotChat } from "../hooks/useBotChat";
import { botRuntimeSlot } from "../providers/botRuntimeSlot";
import { resetThreadStoresForTest, threadStoreFor } from "./threadStore";
import { ThreadSyncProvider } from "./ThreadSync";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class FakeAgent extends EventTarget {
  readonly OPEN = 1;
  readyState = 1;
  readonly call = vi.fn<(method: string, args: unknown[]) => Promise<unknown>>();
  push(frame: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }
}

interface FakeChat {
  messages: UIMessage[];
  status: "ready" | "submitted" | "streaming" | "error";
  isStreaming: boolean;
  isRecovering: boolean;
  error: Error | undefined;
  connectionError: null;
  sendMessage: ReturnType<typeof vi.fn>;
  setMessages: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

const h = vi.hoisted(() => ({
  agent: null as unknown,
  chat: null as unknown,
  suspend: false,
  pending: new Promise<never>(() => undefined),
  options: null as unknown,
}));

vi.mock("agents/react", () => ({
  useAgent: (options: unknown) => {
    h.options = options;
    if (h.suspend) use(h.pending);
    return h.agent;
  },
}));
vi.mock("agents/chat/react", () => ({ useAgentChat: () => h.chat }));

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc", revision: 1 } as unknown as BotOwnerSession;
const OWNER = "u1@https://bot.test";
const RUNTIME: BotRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
  randomId: (() => {
    let next = 0;
    return () => `id-${String(++next)}`;
  })(),
  threadReplica: null,
  replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
  homeSnapshot: null,
};

const msg = (id: string, role: UIMessage["role"] = "assistant", text = id): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
});

let agent: FakeAgent;
let chat: FakeChat;
/** 线程视图 + 执行端旁路状态（同两壳：旁路帧处理器由执行端发布，状态按线程键读）。 */
const probe: { current: (BotChat & ExecutionTargetThreadState) | null } = { current: null };
const renew = vi.fn();

function View() {
  const chatView = useBotChat(SESSION, "b1");
  const side = useExecutionTargetThreadState(chatView.thread);
  useLayoutEffect(() => {
    probe.current = { ...chatView, ...side };
  });
  return createElement(
    "ul",
    { "data-testid": "thread" },
    chatView.messages.map((message) => createElement("li", { key: message.id }, message.id)),
  );
}

function tree() {
  return createElement(
    Fragment,
    null,
    createElement(
      Suspense,
      { fallback: null },
      createElement(ThreadSyncProvider, {
        session: SESSION,
        botId: "b1",
        demand: ACTIVE_MARKET_DATA_DEMAND,
        connection: { mountId: "m", generation: 0, armed: true, renew },
        onTurnSettled: () => undefined,
        sideFrames: EXECUTION_TARGET_SIDE_FRAMES,
      }),
    ),
    createElement(View),
  );
}

function mount(runtime: BotRuntime = RUNTIME) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(botRuntimeSlot, runtime),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ],
      },
      createElement(QueryClientProvider, { client }, children),
    );
  return render(tree(), { wrapper });
}

const shown = () => screen.getByTestId("thread").textContent;
const latest = new Proxy({} as BotChat & ExecutionTargetThreadState, {
  get: (_target, key) => {
    if (probe.current === null) throw new Error("View not rendered");
    return probe.current[key as keyof BotChat];
  },
});

beforeEach(() => {
  agent = new FakeAgent();
  chat = {
    messages: [],
    status: "ready",
    isStreaming: false,
    isRecovering: false,
    error: undefined,
    connectionError: null,
    sendMessage: vi.fn(),
    setMessages: vi.fn(),
    stop: vi.fn(),
  };
  h.agent = agent;
  h.chat = chat;
  h.suspend = false;
  probe.current = null;
  renew.mockReset();
});

afterEach(() => {
  // 先卸载上一个用例的树：否则注册表清空时它会按旧 runtime 重建同键 store
  cleanup();
  resetThreadStoresForTest();
});

describe("<ThreadSync> 挂起", () => {
  it("换票挂起时线程视图照常渲染 store 里的内容，发送置灰", () => {
    h.suspend = true;
    const store = threadStoreFor(OWNER, "b1");
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [msg("u1", "user"), msg("a1")],
      version: 2,
      hasOlder: false,
      readBoundary: null,
    });
    mount();
    expect(shown()).toBe("u1a1");
    expect(latest.ready).toBe(false);
    expect(latest.syncState).toBe("synced");
  });

  it("首次进入（没有内容）挂起时：同步中、不判空线程", () => {
    h.suspend = true;
    mount();
    expect([latest.syncState, latest.isEmpty, latest.messages]).toEqual(["syncing", false, []]);
  });
});

describe("<ThreadSync> 连上之后", () => {
  it("升级 URL 的 since 现读 store（末条 id : 版本号）", async () => {
    mount();
    const query = (h.options as { query: () => Promise<Record<string, string>> }).query;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ticket: "t-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(query()).resolves.toEqual({ bot: "b1", ticket: "t-1" });
    act(() =>
      agent.push({
        type: "sigla_thread_sync",
        mode: "reset",
        messages: [msg("a1")],
        version: 4,
        hasOlder: false,
        readBoundary: null,
      }),
    );
    await expect(query()).resolves.toMatchObject({ since: "a1:4" });
    vi.restoreAllMocks();
  });

  it("冷启动：副本读完才定游标，since 带上副本的末条 id : 版本号", async () => {
    let release: (value: unknown) => void = () => undefined;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const runtime: BotRuntime = {
      ...RUNTIME,
      threadReplica: {
        read: async () => {
          await gate;
          return { version: 7, messages: [msg("r1")], hasOlder: false, readingAnchor: null };
        },
        write: () => Promise.resolve(),
        remove: () => Promise.resolve(),
        clear: () => Promise.resolve(),
      },
    };
    mount(runtime);
    expect(latest.syncState).toBe("hydrating");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ticket: "t-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    const query = (h.options as { query: () => Promise<Record<string, string>> }).query();
    await act(async () => {
      release(undefined);
      await gate;
    });
    await expect(query).resolves.toMatchObject({ since: "r1:7" });
    expect(shown()).toBe("r1");
    vi.restoreAllMocks();
  });

  it("sigla_thread_* 帧进 store：已同步、按 id 替换 / 追加；同步后 0 条才是空线程", () => {
    mount();
    expect(latest.ready).toBe(true);
    act(() =>
      agent.push({
        type: "sigla_thread_sync",
        mode: "reset",
        messages: [],
        version: 0,
        hasOlder: false,
        readBoundary: null,
      }),
    );
    expect(latest.isEmpty).toBe(true);
    act(() =>
      agent.push({
        type: "sigla_thread_delta",
        messages: [msg("u1", "user"), msg("a1")],
        version: 2,
      }),
    );
    expect(shown()).toBe("u1a1");
    expect(latest.isEmpty).toBe(false);
    // 别的帧 / 坏帧不动 store
    act(() => agent.push({ type: "cf_agent_chat_messages", messages: [msg("zzz")] }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    act(() => agent.push({ type: "sigla_thread_delta", messages: [{ id: 1 }], version: 3 }));
    expect(shown()).toBe("u1a1");
  });

  it("sigla_computer_output 帧只进实时尾部（不进线程 store）；重复 seq 丢掉", () => {
    mount();
    act(() =>
      agent.push({ type: "sigla_computer_output", toolCallId: "c1", seq: 0, chunk: "a\n" }),
    );
    expect(latest.computerTails).toEqual({ c1: "a\n" });
    expect(shown()).toBe("");
    act(() =>
      agent.push({ type: "sigla_computer_output", toolCallId: "c1", seq: 0, chunk: "dup" }),
    );
    expect(latest.computerTails).toEqual({ c1: "a\n" });
    act(() =>
      agent.push({ type: "sigla_computer_output", toolCallId: "c1", seq: 1, chunk: "b\n" }),
    );
    expect(latest.computerTails).toEqual({ c1: "a\nb\n" });
    expect(shown()).toBe("");
  });

  it("sigla_desktop_confirmation 帧只进确认状态旁路（不进线程 store），后到的状态覆盖", () => {
    mount();
    act(() =>
      agent.push({
        type: "sigla_desktop_confirmation",
        toolCallId: "c1",
        nodeId: "n1",
        nodeName: "MacBook Pro",
        state: "pending",
        by: null,
      }),
    );
    expect(latest.desktopConfirmations).toEqual({
      c1: { state: "pending", by: null, byName: null, nodeId: "n1", nodeName: "MacBook Pro" },
    });
    expect(shown()).toBe("");
    act(() =>
      agent.push({
        type: "sigla_desktop_confirmation",
        toolCallId: "c1",
        nodeId: "n1",
        nodeName: "MacBook Pro",
        state: "allowed",
        by: "phone",
        byName: "Pixel 9",
      }),
    );
    // 手机批准带手机名（SIGLA-2253）：「已允许（由 Pixel 9）」
    expect(latest.desktopConfirmations["c1"]).toMatchObject({
      state: "allowed",
      by: "phone",
      byName: "Pixel 9",
    });
    // 坏帧丢掉：不改状态、也不当成线程帧
    act(() => agent.push({ type: "sigla_desktop_confirmation", toolCallId: "" }));
    expect(latest.desktopConfirmations["c1"]).toMatchObject({ state: "allowed" });
    expect(shown()).toBe("");
  });

  it("在途层叠在 store 之上；busy 回落后清空在途层（本轮已随增量帧进 store）", () => {
    const view = mount();
    act(() =>
      agent.push({ type: "sigla_thread_delta", messages: [msg("u0", "user")], version: 1 }),
    );
    chat.messages = [msg("u1", "user"), msg("a1", "assistant", "stre")];
    chat.status = "streaming";
    chat.isStreaming = true;
    view.rerender(tree());
    expect(shown()).toBe("u0u1a1");
    expect(latest.busy).toBe(true);

    act(() =>
      agent.push({
        type: "sigla_thread_delta",
        messages: [msg("u1", "user"), msg("a1")],
        version: 2,
      }),
    );
    chat.status = "ready";
    chat.isStreaming = false;
    view.rerender(tree());
    expect(chat.setMessages).toHaveBeenCalledWith([]);
    expect(latest.messages.map((message) => message.parts)).toEqual([
      [{ type: "text", text: "u0" }],
      [{ type: "text", text: "u1" }],
      [{ type: "text", text: "a1" }],
    ]);
  });

  it("send：附件只以领域 ID 进帧 body；没有附件不带 body；id 由队列生成并可重发", async () => {
    mount();
    const attachments = [{ kind: "position", coin: "BTC" }] as const;
    await act(async () => {
      latest.send("hi", attachments);
      await Promise.resolve();
    });
    const first = chat.sendMessage.mock.calls[0]![0] as { id: string };
    expect(chat.sendMessage).toHaveBeenCalledWith(
      { id: expect.any(String), role: "user", parts: [{ type: "text", text: "hi" }] },
      { body: { [CHAT_ATTACHMENTS_FIELD]: attachments } },
    );
    // 服务端回显后才轮到下一条（队列不越过未确认的队首）
    act(() =>
      agent.push({
        type: "sigla_thread_delta",
        messages: [msg(first.id, "user", "hi")],
        version: 2,
      }),
    );
    await act(async () => {
      latest.send("plain");
      await Promise.resolve();
    });
    expect(chat.sendMessage).toHaveBeenLastCalledWith(
      { id: expect.any(String), role: "user", parts: [{ type: "text", text: "plain" }] },
      undefined,
    );
  });

  it("send：消息先由队列乐观显示；服务端回显同 id 后清出队列", async () => {
    mount();
    await act(async () => {
      latest.send("hi");
      await Promise.resolve();
    });
    const sent = chat.sendMessage.mock.calls[0]![0] as { id: string }; // 首次发送用整条消息（id 由队列生成）
    expect(latest.messages.map((message) => message.id)).toEqual([sent.id]);
    expect(threadStoreFor(OWNER, "b1").getState().conversation.outbox).toMatchObject([
      { messageId: sent.id, status: "pending" },
    ]);
    act(() =>
      agent.push({
        type: "sigla_thread_delta",
        messages: [msg(sent.id, "user", "hi")],
        version: 2,
      }),
    );
    expect(threadStoreFor(OWNER, "b1").getState().conversation.outbox).toEqual([]);
    expect(shown()).toBe(sent.id);
  });

  it("发送失败：消息留在队列里；重连后用同一 messageId 自动重试", async () => {
    mount();
    chat.sendMessage.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      latest.send("hi");
      await Promise.resolve();
      await Promise.resolve();
    });
    const first = chat.sendMessage.mock.calls[0]![0] as { id: string };
    expect(threadStoreFor(OWNER, "b1").getState().conversation.outbox).toMatchObject([
      { messageId: first.id, status: "failed", error: "offline" },
    ]);
    expect(shown()).toBe(first.id);

    act(() => {
      agent.readyState = 3;
      agent.dispatchEvent(new Event("close"));
    });
    agent.readyState = 1;
    await act(async () => {
      agent.dispatchEvent(new Event("open"));
      await Promise.resolve();
    });
    expect(chat.sendMessage).toHaveBeenCalledTimes(2);
    expect(chat.sendMessage.mock.calls[1]![0]).toMatchObject({ id: first.id });
  });

  it("请求没起来就进 error：队列标 failed；重连后自动重发同一 messageId", async () => {
    const view = mount();
    chat.sendMessage.mockResolvedValueOnce(undefined);
    await act(async () => {
      latest.send("hi");
      await Promise.resolve();
    });
    const first = chat.sendMessage.mock.calls[0]![0] as { id: string };
    expect(threadStoreFor(OWNER, "b1").getState().conversation.outbox).toMatchObject([
      { messageId: first.id, status: "pending" },
    ]);

    // socket 写失败：请求没起来，chat 进 error（sendMessage 本身已 resolve，不能当成功）
    chat.status = "error";
    chat.error = new Error("socket write failed");
    view.rerender(tree());
    await act(async () => {
      await Promise.resolve();
    });
    expect(threadStoreFor(OWNER, "b1").getState().conversation.outbox).toMatchObject([
      { messageId: first.id, status: "failed", error: "socket write failed" },
    ]);

    act(() => {
      agent.readyState = 3;
      agent.dispatchEvent(new Event("close"));
    });
    agent.readyState = 1;
    await act(async () => {
      agent.dispatchEvent(new Event("open"));
      await Promise.resolve();
    });
    expect(chat.sendMessage).toHaveBeenCalledTimes(2);
    expect(chat.sendMessage.mock.calls[1]![0]).toMatchObject({ id: first.id });
  });

  it("loadOlder：agent.call(loadOlder, [最早一条, 50]) 前插；cursor_not_found → 作废游标并换一代连接", async () => {
    mount();
    act(() =>
      agent.push({
        type: "sigla_thread_sync",
        mode: "reset",
        messages: [msg("m3"), msg("m4")],
        version: 5,
        hasOlder: true,
        readBoundary: null,
      }),
    );
    agent.call.mockResolvedValueOnce({ messages: [msg("m1"), msg("m2")], hasOlder: true });
    await act(async () => {
      latest.loadOlder();
      await Promise.resolve();
    });
    expect(agent.call).toHaveBeenCalledWith("loadOlder", ["m3", 50]);
    expect(shown()).toBe("m1m2m3m4");

    agent.call.mockRejectedValueOnce(new Error("cursor_not_found"));
    await act(async () => {
      latest.loadOlder();
      await Promise.resolve();
    });
    expect(renew).toHaveBeenCalledOnce();
    const query = (h.options as { query: () => Promise<Record<string, string>> }).query;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ticket: "t-2" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(query()).resolves.not.toHaveProperty("since");
    vi.restoreAllMocks();
  });

  it("连接关上：发送置灰", () => {
    mount();
    act(() => {
      agent.readyState = 3;
      agent.dispatchEvent(new Event("close"));
    });
    expect(latest.ready).toBe(false);
  });
});
