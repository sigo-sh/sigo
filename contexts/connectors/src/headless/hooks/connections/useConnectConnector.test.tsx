// @vitest-environment jsdom
// 授权交接状态机（SIGLA-2391 / SIGLA-2392 / SIGLA-2393，ADR-0295 §5 §6，ADR-0302）：对假端口测等待 / 成功 / 拒绝 / 窗被关即查 /
// 弹窗被拦（web 弹窗），会话结束即查 / 关掉会话即删草稿（mobile 认证会话），回到 Sigla 即查（桌面系统浏览器），回前台立即查、推送
// 先到（三端共用）；新账号待确认：完成码经本端通道到达才看账号、确认后落成，拿不到完成码就停在等待；重新授权带目标连接。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { ConnectionDraftView } from "../../../domain/connections/connectionDraft";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { connectorsRuntimeSlot } from "../../providers/connectorsRuntimeSlot";
import { refreshAfterConnectionDraftPush } from "./connectionKeys";
import {
  useConnectConnector,
  type ConnectAuthPort,
  type ConnectAuthSessionResult,
  type ConnectAuthWindow,
} from "./useConnectConnector";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc" } as OwnerSessionRef;

const mocks = vi.hoisted(() => ({
  authorizeConnection: vi.fn(),
  connectionDraft: vi.fn(),
  cancelConnectionDraft: vi.fn(),
  reviewConnectionDraft: vi.fn(),
  confirmConnectionDraft: vi.fn(),
  setConnectionGrant: vi.fn(),
}));

vi.mock("../../../infrastructure/client/connectorsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infrastructure/client/connectorsApi")>()),
  createConnectorsApi: () => mocks,
}));

/** 前后台信号的假件：测「回前台立即查」时手动派发。 */
const visibilityListeners = new Set<(visible: boolean) => void>();

const RUNTIME: ConnectorsRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: {
    isVisible: () => true,
    subscribe: (listener) => {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
  },
};

const DRAFT = (overrides: Partial<ConnectionDraftView>): ConnectionDraftView => ({
  draftId: "d1",
  connectorId: "google_calendar",
  status: "pending",
  connectionId: null,
  reconnected: false,
  failure: null,
  externalAccount: null,
  alias: null,
  ...overrides,
});

const CODE = "c".repeat(43);

function fakeWindow() {
  const state = { url: null as string | null, closed: false, closeCalls: 0 };
  const window: ConnectAuthWindow = {
    navigate: (url) => {
      state.url = url;
    },
    closed: () => state.closed,
    close: () => {
      state.closeCalls += 1;
      state.closed = true;
    },
  };
  return { state, window };
}

function mountPort(
  port: ConnectAuthPort,
  onConnected?: () => void,
  extra: { readonly autoConfirm?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: 0 }, queries: { retry: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(connectorsRuntimeSlot, RUNTIME),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ],
      },
      createElement(QueryClientProvider, { client }, children),
    );
  const hook = renderHook(
    () =>
      useConnectConnector(
        SESSION,
        port,
        onConnected === undefined ? extra : { ...extra, onConnected },
      ),
    { wrapper },
  );
  return { ...hook, client };
}

/** web 弹窗的同源完成页广播：`complete(code)` 模拟「已完成」页广播完成码。 */
const completionListeners = new Set<(code: string | null) => void>();
function complete(code: string | null) {
  for (const listener of completionListeners) listener(code);
}

function popupPort(openWindow: () => ConnectAuthWindow | null): ConnectAuthPort {
  return {
    kind: "popup",
    client: "web",
    openWindow,
    onCompletion: (listener) => {
      completionListeners.add(listener);
      return () => completionListeners.delete(listener);
    },
  };
}

function mount(openWindow: () => ConnectAuthWindow | null) {
  return mountPort(popupPort(openWindow));
}

/** mobile 认证会话的假端口：`end(result)` 模拟会话结束（`returned` 可带回跳里的完成码）。 */
function fakeSession() {
  let end: (result: ConnectAuthSessionResult) => void = () => undefined;
  const opened: string[] = [];
  const port: ConnectAuthPort = {
    kind: "session",
    client: "mobile",
    openSession: (url) => {
      opened.push(url);
      return new Promise((resolve) => {
        end = resolve;
      });
    },
  };
  return {
    port,
    opened,
    end: (result: "returned" | "dismissed", code: string | null = null) =>
      end(result === "returned" ? { kind: "returned", code } : { kind: "dismissed" }),
  };
}

/** 桌面系统浏览器的假端口：`back(code?)` 模拟所有者回到 Sigla（深链带回完成码 / 窗口聚焦不带）。 */
function fakeExternal() {
  const opened: string[] = [];
  const listeners = new Set<(code: string | null) => void>();
  const port: ConnectAuthPort = {
    kind: "external",
    client: "desktop",
    openExternal: (url) => opened.push(url),
    onReturn: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    port,
    opened,
    back: (code: string | null = null) => {
      for (const listener of listeners) listener(code);
    },
  };
}

/** 比 2 秒轮询间隔短得多：在这之内到 connected，说明是「立即查」而不是等下一次轮询。 */
const IMMEDIATE = { timeout: 800 };

beforeEach(() => {
  visibilityListeners.clear();
  completionListeners.clear();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.authorizeConnection.mockResolvedValue({
    draftId: "d1",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1",
  });
  mocks.cancelConnectionDraft.mockResolvedValue(undefined);
});

describe("useConnectConnector", () => {
  it("点击同步开窗 → 拿到 URL 后导航 → 草稿 active 即 connected 并关窗", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", ["b1"]));
    expect(result.current.phase).toEqual({ kind: "starting", connectorId: "google_calendar" });
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(popup.state.url).toContain("accounts.google.com");
    expect(mocks.authorizeConnection).toHaveBeenCalledWith(
      "google_calendar",
      ["b1"],
      "web",
      undefined,
    );

    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", reconnected: false }),
    );
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 5_000 });
    expect(result.current.phase).toMatchObject({ connectionId: "c1", reconnected: false });
    expect(popup.state.closeCalls).toBe(1);
    // 窗被我们关掉后的那次立即查不再重复副作用。
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(popup.state.closeCalls).toBe(1);
  });

  it("所有者拒绝 → failed / denied", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "failed", failure: "denied" }));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() =>
      expect(result.current.phase).toEqual({
        kind: "failed",
        connectorId: "google_calendar",
        reason: "denied",
      }),
    );
  });

  it("窗被关、立即查到已落成 → connected", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const onConnected = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        RuntimeRegistryProvider,
        {
          create: () => [
            bindRuntime(connectorsRuntimeSlot, RUNTIME),
            bindRuntime(platformRuntimeSlot, PLATFORM),
          ],
        },
        createElement(QueryClientProvider, { client }, children),
      );
    const { result } = renderHook(
      () =>
        useConnectConnector(
          SESSION,
          popupPort(() => popup.window),
          { onConnected },
        ),
      { wrapper },
    );
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c9" }));
    popup.state.closed = true;
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 3_000 });
    expect(onConnected).toHaveBeenCalledWith({
      connectionId: "c9",
      reconnected: false,
      alias: null,
    });
  });

  it("窗被关时立即查：还在等 → 回空闲（不删草稿，授权页的 COOP 可能让 closed 提前为真）", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    popup.state.closed = true;
    await waitFor(() => expect(result.current.phase.kind).toBe("idle"), { timeout: 3_000 });
    expect(mocks.cancelConnectionDraft).not.toHaveBeenCalled();
  });

  it("弹窗被拦 → blocked；再点一次用同一 URL 打开", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    let allow = false;
    const { result } = mount(() => (allow ? popup.window : null));
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("blocked"));
    allow = true;
    act(() => result.current.reopen());
    expect(result.current.phase.kind).toBe("waiting");
    expect(popup.state.url).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
  });

  it("发起失败（authorize 报错）→ failed / error，窗关掉", async () => {
    const popup = fakeWindow();
    mocks.authorizeConnection.mockRejectedValue(new Error("boom"));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "failed", reason: "error" }),
    );
    expect(popup.state.closeCalls).toBe(1);
  });

  it("取消：删草稿、关窗、回空闲", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => result.current.cancel());
    expect(result.current.phase.kind).toBe("idle");
    await waitFor(() => expect(mocks.cancelConnectionDraft).toHaveBeenCalledWith("d1"));
    expect(popup.state.closed).toBe(true);
  });
});

describe("useConnectConnector：mobile 认证会话", () => {
  it("拿到 URL 才开会话（不用同步开窗）；发起端报 mobile；会话回跳即查 → connected", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const onConnected = vi.fn();
    const { result } = mountPort(session.port, onConnected);
    act(() => result.current.connect("google_calendar", ["b1"]));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(mocks.authorizeConnection).toHaveBeenCalledWith(
      "google_calendar",
      ["b1"],
      "mobile",
      undefined,
    );
    expect(session.opened).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?x=1"]);
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalledTimes(1));

    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c1" }));
    act(() => session.end("returned"));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
    expect(onConnected).toHaveBeenCalledWith({
      connectionId: "c1",
      reconnected: false,
      alias: null,
    });
    expect(mocks.cancelConnectionDraft).not.toHaveBeenCalled();
  });

  it("所有者关掉会话、草稿还在等 → 删草稿、回空闲", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mountPort(session.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => session.end("dismissed"));
    await waitFor(() => expect(result.current.phase.kind).toBe("idle"), IMMEDIATE);
    expect(mocks.cancelConnectionDraft).toHaveBeenCalledWith("d1");
  });

  it("关掉会话的那一刻回调其实已落成 → 照样 connected，不删草稿", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result } = mountPort(session.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c2" }));
    act(() => session.end("dismissed"));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
    expect(mocks.cancelConnectionDraft).not.toHaveBeenCalled();
  });

  it("App 回到前台 → 立即查（不等 2 秒轮询）", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result } = mountPort(session.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalledTimes(1));
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c3" }));
    act(() => {
      for (const listener of visibilityListeners) listener(true);
    });
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
  });
});

describe("useConnectConnector：桌面系统浏览器", () => {
  it("系统浏览器打开授权页；没有「被拦」态；所有者回到 Sigla 即查 → connected", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result } = mountPort(browser.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(mocks.authorizeConnection).toHaveBeenCalledWith(
      "google_calendar",
      [],
      "desktop",
      undefined,
    );
    expect(browser.opened).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?x=1"]);
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalledTimes(1));
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c4" }));
    act(() => browser.back());
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
  });

  it("标签页被关了可以再开一次；取消即删草稿", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mountPort(browser.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => result.current.reopen());
    expect(browser.opened).toHaveLength(2);
    act(() => result.current.cancel());
    expect(result.current.phase.kind).toBe("idle");
    await waitFor(() => expect(mocks.cancelConnectionDraft).toHaveBeenCalledWith("d1"));
  });

  it("所有者状态推送先于轮询到达 → 立即查到 connected", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result, client } = mountPort(browser.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalledTimes(1));
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "active", connectionId: "c5" }));
    act(() => refreshAfterConnectionDraftPush(client, RUNTIME, "testnet", SESSION));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
  });
});

describe("useConnectConnector：新账号待确认（ADR-0302）", () => {
  const REVIEWED = DRAFT({
    status: "confirming",
    externalAccount: "alice@example.com",
    alias: "alice",
  });

  it("web：同源完成页广播完成码 → 看到账号与默认别名 → 改别名确认 → connected", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(REVIEWED);
    mocks.confirmConnectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c7", alias: "work" }),
    );
    const onConnected = vi.fn();
    const { result } = mountPort(
      popupPort(() => popup.window),
      onConnected,
    );
    act(() => result.current.connect("google_calendar", ["b1"]));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalled());
    // 没有完成码：停在等待，不读账号。
    expect(result.current.phase.kind).toBe("waiting");
    expect(mocks.reviewConnectionDraft).not.toHaveBeenCalled();

    act(() => complete(CODE));
    await waitFor(() =>
      expect(result.current.phase).toEqual({
        kind: "confirm",
        connectorId: "google_calendar",
        externalAccount: "alice@example.com",
        defaultAlias: "alice",
        submitting: false,
        aliasError: null,
      }),
    );
    expect(mocks.reviewConnectionDraft).toHaveBeenCalledWith("d1", CODE);

    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c7", alias: "work", externalAccount: "a" }),
    );
    act(() => result.current.confirm("work"));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 3_000 });
    expect(mocks.confirmConnectionDraft).toHaveBeenCalledWith("d1", CODE, "work");
    expect(onConnected).toHaveBeenCalledWith({
      connectionId: "c7",
      reconnected: false,
      alias: "work",
    });
  });

  it("mobile：认证会话回跳带完成码 → 确认弹窗；默认别名不传", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(REVIEWED);
    mocks.confirmConnectionDraft.mockResolvedValue(DRAFT({ status: "active" }));
    const { result } = mountPort(session.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => session.end("returned", CODE));
    await waitFor(() => expect(result.current.phase.kind).toBe("confirm"), IMMEDIATE);
    act(() => result.current.confirm(undefined));
    await waitFor(() =>
      expect(mocks.confirmConnectionDraft).toHaveBeenCalledWith("d1", CODE, undefined),
    );
  });

  it("桌面：深链带回完成码 → 确认；窗口聚焦（没有码）不算", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(REVIEWED);
    const { result } = mountPort(browser.port);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalled());
    act(() => browser.back(null));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(result.current.phase.kind).toBe("waiting");
    act(() => browser.back(CODE));
    await waitFor(() => expect(result.current.phase.kind).toBe("confirm"), IMMEDIATE);
  });

  it("别名被占 → 留在确认，带 alias_taken；取消即删草稿", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(REVIEWED);
    mocks.confirmConnectionDraft.mockRejectedValue(new ConnectorsApiError("alias_taken"));
    const { result } = mount(() => popup.window);
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalled());
    act(() => complete(CODE));
    await waitFor(() => expect(result.current.phase.kind).toBe("confirm"));
    act(() => result.current.confirm("bob"));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "confirm", aliasError: "alias_taken" }),
    );
    act(() => result.current.cancel());
    expect(result.current.phase.kind).toBe("idle");
    await waitFor(() => expect(mocks.cancelConnectionDraft).toHaveBeenCalledWith("d1"));
  });
});

describe("useConnectConnector：一键连接 autoConfirm（ADR-0335）", () => {
  it("mobile：回跳带完成码 → 不读账号、直接用默认别名确认 → connected", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.confirmConnectionDraft.mockImplementation(() => {
      mocks.connectionDraft.mockResolvedValue(
        DRAFT({ status: "active", connectionId: "c9", alias: "alice" }),
      );
      return Promise.resolve(DRAFT({ status: "active" }));
    });
    const onConnected = vi.fn();
    const { result } = mountPort(session.port, onConnected, { autoConfirm: true });
    act(() => result.current.connect("google_calendar", ["b1", "b2"]));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(mocks.authorizeConnection).toHaveBeenCalledWith(
      "google_calendar",
      ["b1", "b2"],
      "mobile",
      undefined,
    );
    act(() => session.end("returned", CODE));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 3_000 });
    expect(mocks.confirmConnectionDraft).toHaveBeenCalledWith("d1", CODE, undefined);
    expect(mocks.reviewConnectionDraft).not.toHaveBeenCalled();
    expect(onConnected).toHaveBeenCalledWith({
      connectionId: "c9",
      reconnected: false,
      alias: "alice",
    });
  });

  it("web：完成页广播完成码 → 自动确认；确认失败（非别名）→ failed / error", async () => {
    const popup = fakeWindow();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.confirmConnectionDraft.mockRejectedValue(new ConnectorsApiError("draft_not_found"));
    const { result } = mountPort(
      popupPort(() => popup.window),
      undefined,
      { autoConfirm: true },
    );
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalled());
    act(() => complete(CODE));
    await waitFor(() =>
      expect(result.current.phase).toEqual({
        kind: "failed",
        connectorId: "google_calendar",
        reason: "error",
      }),
    );
    expect(mocks.confirmConnectionDraft).toHaveBeenCalledWith("d1", CODE, undefined);
    expect(mocks.reviewConnectionDraft).not.toHaveBeenCalled();
  });

  it("别名被拒（兜底）→ 回到确认步让所有者改", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(
      DRAFT({ status: "confirming", externalAccount: "alice@example.com", alias: "alice" }),
    );
    mocks.confirmConnectionDraft.mockRejectedValue(new ConnectorsApiError("alias_taken"));
    const { result } = mountPort(session.port, undefined, { autoConfirm: true });
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => session.end("returned", CODE));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "confirm", aliasError: "alias_taken" }),
    );
  });

  it("重新授权不受 autoConfirm 影响：同账号回调即落成，不调确认", async () => {
    const session = fakeSession();
    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", reconnected: true, alias: "work" }),
    );
    const { result } = mountPort(session.port, undefined, { autoConfirm: true });
    act(() => result.current.reconnect("google_calendar", "c1"));
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalled());
    act(() => session.end("returned", null));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 3_000 });
    expect(mocks.confirmConnectionDraft).not.toHaveBeenCalled();
  });
});

describe("useConnectConnector：重新授权", () => {
  it("reconnect 带目标连接发起；回调即落成 → connected / reconnected，带别名", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const onConnected = vi.fn();
    const { result } = mountPort(browser.port, onConnected);
    act(() => result.current.reconnect("google_calendar", "conn-1"));
    expect(result.current.reconnecting).toBe(true);
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(mocks.authorizeConnection).toHaveBeenCalledWith(
      "google_calendar",
      [],
      "desktop",
      "conn-1",
    );
    await waitFor(() => expect(mocks.connectionDraft).toHaveBeenCalledTimes(1));
    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "conn-1", reconnected: true, alias: "work" }),
    );
    act(() => browser.back());
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), IMMEDIATE);
    expect(onConnected).toHaveBeenCalledWith({
      connectionId: "conn-1",
      reconnected: true,
      alias: "work",
    });
  });

  it("登录了另一个账号 → failed / account_mismatch；到上限 → failed / connection_limit", async () => {
    const browser = fakeExternal();
    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "failed", failure: "account_mismatch" }),
    );
    const { result } = mountPort(browser.port);
    act(() => result.current.reconnect("google_calendar", "conn-1"));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "failed", reason: "account_mismatch" }),
    );
    mocks.authorizeConnection.mockRejectedValue(new ConnectorsApiError("connection_limit"));
    act(() => result.current.connect("google_calendar", []));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "failed", reason: "connection_limit" }),
    );
  });
});

describe("开写的增量授权（SIGLA-2394，ADR-0290 §4）", () => {
  beforeEach(() => {
    mocks.setConnectionGrant.mockReset();
    mocks.connectionDraft.mockReset();
  });

  it("缺写 scope：PUT 回授权 URL → 预开的窗导航过去；草稿落成即 connected，upgrading 指向这一行", async () => {
    const { state, window } = fakeWindow();
    mocks.setConnectionGrant.mockResolvedValue({
      kind: "needs_authorization",
      view: { draftId: "d1", authorizeUrl: "https://accounts.google.com/upgrade" },
    });
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mount(() => window);
    act(() => result.current.upgrade("google_calendar", "c1", "b1"));
    await waitFor(() => expect(state.url).toBe("https://accounts.google.com/upgrade"));
    expect(mocks.setConnectionGrant).toHaveBeenCalledWith("c1", "b1", {
      level: "write",
      client: "web",
    });
    expect(result.current.upgrading).toEqual({ connectionId: "c1", botId: "b1" });
    expect(result.current.reconnecting).toBe(false);
    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", reconnected: true }),
    );
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 5000 });
    expect(state.closeCalls).toBe(1);
  });

  it("scope 已够：PUT 当场落了 → 关掉预开的窗、直接 connected，不轮询草稿", async () => {
    const { state, window } = fakeWindow();
    mocks.setConnectionGrant.mockResolvedValue({ kind: "updated", connection: {} });
    const { result } = mount(() => window);
    act(() => result.current.upgrade("google_calendar", "c1", "b1"));
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"));
    expect(state.closeCalls).toBe(1);
    expect(mocks.connectionDraft).not.toHaveBeenCalled();
  });

  it("所有者在同意页取消写那一项：草稿 failed / denied", async () => {
    const { window } = fakeWindow();
    mocks.setConnectionGrant.mockResolvedValue({
      kind: "needs_authorization",
      view: { draftId: "d1", authorizeUrl: "https://accounts.google.com/upgrade" },
    });
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "failed", failure: "denied" }));
    const { result } = mount(() => window);
    act(() => result.current.upgrade("google_calendar", "c1", "b1"));
    await waitFor(() =>
      expect(result.current.phase).toEqual({
        kind: "failed",
        connectorId: "google_calendar",
        reason: "denied",
      }),
    );
  });
});
