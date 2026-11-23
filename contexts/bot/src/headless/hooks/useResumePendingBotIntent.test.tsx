// @vitest-environment jsdom
// 登录后补执行访客意图（SIG-22，合并两壳 SIGLA-1952 / SIGLA-1953）：等会话 + 列表到齐取走一次——发消息进默认 bot
// （没有就先建名为 `Sigla Bot` 的空白 bot）并自动发出；Ask 只预填；模板照常实例化后进该 bot；过时效的意图丢弃。
// 入口声明能处理什么：不能处理的意图（种类不认 / 模板未上架）不取、原样留着、不算补执行中。
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import type { TemplateKey } from "../../domain/value-objects/enums";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import {
  clearPendingBotIntent,
  PENDING_BOT_INTENT_TTL_MS,
  setPendingBotIntent,
  usePendingBotIntent,
  type PendingBotIntentKind,
} from "./pendingBotIntent";
import type { TemplateInstantiationClient } from "./useInstantiateTemplate";
import { useResumePendingBotIntent, type ResumeDraft } from "./useResumePendingBotIntent";
import type { TemplateCopyResolver } from "./useStartTemplate";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = { userId: "u1", walletAddress: "0xabc" } as BotOwnerSession;

const mocks = vi.hoisted(() => ({
  createMutate: vi.fn(),
  instantiateMutate: vi.fn(),
}));

vi.mock("./useBots", () => ({
  useCreateBot: () => ({ mutate: mocks.createMutate, isPending: false }),
}));
vi.mock("./useInstantiateTemplate", () => ({
  useInstantiateTemplate: () => ({
    mutate: mocks.instantiateMutate,
    isPending: false,
    error: null,
  }),
}));

/** 模板实例化客户端的替身（请求本身被上面的 `useInstantiateTemplate` mock 掉）。 */
const TEMPLATE_CLIENT: TemplateInstantiationClient<string> = {
  instantiate: () => Promise.reject(new Error("not used")),
  sessionError: () => new Error("session"),
  isSessionInvalid: () => false,
  failureOf: (error) => (error == null ? null : "unknown"),
  deviceTimeZone: () => "UTC",
};

const COPY = { name: "Risk Watch", instructions: "watch", routineName: "risk", task: "check" };
const ALL_TEMPLATES: TemplateCopyResolver = () => COPY;

function bot(botId: string, lastMessageAt: string | null): BotView {
  return { botId, name: botId, lastMessageAt } as BotView;
}

interface Props {
  readonly session: BotOwnerSession | null;
  readonly bots: readonly BotView[] | undefined;
  readonly kinds?: readonly PendingBotIntentKind[];
  readonly templateCopy?: TemplateCopyResolver;
  readonly ttlMs?: number;
}

const open = vi.fn<(botId: string, draft?: ResumeDraft) => void>();
const onFailed = vi.fn();

function mount(initial: Props) {
  return renderHook(
    ({
      session,
      bots,
      kinds = ["send", "ask", "template"],
      templateCopy = ALL_TEMPLATES,
      ttlMs,
    }: Props) =>
      useResumePendingBotIntent({
        session,
        bots,
        kinds,
        templateCopy,
        templateClient: TEMPLATE_CLIENT,
        ...(ttlMs === undefined ? {} : { ttlMs }),
        open,
        onFailed,
      }),
    { initialProps: initial },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPendingBotIntent();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useResumePendingBotIntent", () => {
  it("会话 / 列表没到齐前不动（算补执行中），到齐后进最近聊过的 bot 并自动发出，只一次", () => {
    setPendingBotIntent({ kind: "send", text: "What moved overnight?" });
    const hook = mount({ session: null, bots: undefined });
    expect(hook.result.current.resuming).toBe(true);
    hook.rerender({ session: SESSION, bots: undefined });
    expect(open).not.toHaveBeenCalled();
    const bots = [bot("a", "2026-11-01T00:00:00Z"), bot("b", "2026-11-03T00:00:00Z")];
    hook.rerender({ session: SESSION, bots });
    hook.rerender({ session: SESSION, bots: [...bots] });
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("b", { text: "What moved overnight?", send: true });
    expect(hook.result.current.resuming).toBe(false);
  });

  it("还没有 bot ⇒ 先建名为 Sigla Bot 的空白 bot（不经 i18n），建好进它的对话并自动发出；建失败 onFailed 一次", () => {
    setPendingBotIntent({ kind: "send", text: "hi" });
    mount({ session: SESSION, bots: [] });
    expect(mocks.createMutate).toHaveBeenCalledOnce();
    const [input, handlers] = mocks.createMutate.mock.calls[0] as [
      { name: string; instructions: string },
      { onSuccess: (bot: BotView) => void; onError: () => void },
    ];
    expect(input).toMatchObject({ name: "Sigla Bot", instructions: "" });
    handlers.onSuccess(bot("new", null));
    expect(open).toHaveBeenCalledWith("new", { text: "hi", send: true });
    handlers.onError();
    expect(onFailed).toHaveBeenCalledOnce();
  });

  it("Ask 意图 ⇒ 进默认 bot 的对话，原话只预填不发出，不另建 bot", () => {
    setPendingBotIntent({ kind: "ask", text: "long btc 10x" });
    mount({
      session: SESSION,
      bots: [bot("a", "2026-11-01T00:00:00Z"), bot("b", "2026-11-03T00:00:00Z")],
    });
    expect(mocks.createMutate).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("b", { text: "long btc 10x", send: false });
  });

  it("Ask 意图且还没有 bot ⇒ 先建空白 bot，进它的对话、只预填不发出", () => {
    setPendingBotIntent({ kind: "ask", text: "eth long" });
    mount({ session: SESSION, bots: [] });
    expect(mocks.createMutate).toHaveBeenCalledOnce();
    const [, handlers] = mocks.createMutate.mock.calls[0] as [
      unknown,
      { onSuccess: (bot: BotView) => void },
    ];
    handlers.onSuccess(bot("fresh", null));
    expect(open).toHaveBeenCalledWith("fresh", { text: "eth long", send: false });
  });

  it("模板意图 ⇒ 用壳给的文案实例化，建好进该 bot（不带草稿）；失败 onFailed", () => {
    setPendingBotIntent({ kind: "template", templateKey: "risk_watch" });
    mount({ session: SESSION, bots: [] });
    expect(mocks.instantiateMutate).toHaveBeenCalledOnce();
    const [input, handlers] = mocks.instantiateMutate.mock.calls[0] as [
      { templateKey: string; copy: unknown },
      { onSuccess: (r: { bot: BotView }) => void; onError: () => void },
    ];
    expect(input).toMatchObject({ templateKey: "risk_watch", copy: COPY });
    handlers.onSuccess({ bot: bot("rw", null) });
    expect(open).toHaveBeenCalledWith("rw");
    handlers.onError();
    expect(onFailed).toHaveBeenCalledOnce();
  });

  it("超过时效的意图丢弃（壳可放宽 ttlMs）", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ttlMs = PENDING_BOT_INTENT_TTL_MS * 5;
    setPendingBotIntent({ kind: "send", text: "stale" });
    vi.setSystemTime(Date.now() + ttlMs + 1);
    mount({ session: SESSION, bots: [bot("a", null)], ttlMs });
    expect(open).not.toHaveBeenCalled();
    expect(mocks.createMutate).not.toHaveBeenCalled();
    const intent = renderHook(() => usePendingBotIntent());
    expect(intent.result.current).toBeNull();
  });

  it("kinds 不含 ask ⇒ ask 意图不被取出、不算补执行中；换一个含 ask 的入口仍能取到", () => {
    setPendingBotIntent({ kind: "ask", text: "sol" });
    const web = mount({ session: SESSION, bots: [bot("a", null)], kinds: ["send", "template"] });
    expect(web.result.current.resuming).toBe(false);
    expect(open).not.toHaveBeenCalled();
    const intent = renderHook(() => usePendingBotIntent());
    expect(intent.result.current).toEqual({ kind: "ask", text: "sol" });
    web.unmount();
    mount({ session: SESSION, bots: [bot("a", null)], kinds: ["send", "ask", "template"] });
    expect(open).toHaveBeenCalledWith("a", { text: "sol", send: false });
  });

  it("未上架的模板（解析器返回 undefined）不被取出、不实例化、不算补执行中", () => {
    setPendingBotIntent({ kind: "template", templateKey: "risk_watch" });
    const onlyMorning: TemplateCopyResolver = (key: TemplateKey) =>
      key === "morning_brief" ? COPY : undefined;
    const hook = mount({ session: SESSION, bots: [], templateCopy: onlyMorning });
    expect(hook.result.current.resuming).toBe(false);
    expect(mocks.instantiateMutate).not.toHaveBeenCalled();
    const intent = renderHook(() => usePendingBotIntent());
    expect(intent.result.current).toEqual({ kind: "template", templateKey: "risk_watch" });
    act(() => clearPendingBotIntent());
  });
});
