// @vitest-environment jsdom
// Google Drive「添加文件」交接（SIGLA-2401）：要 Picker 地址 → 按端交出去（web 先同步开窗再导航 / 被拦停在 blocked / mobile 认证会话
// 结束即回空闲并刷新连接）；拿地址失败 → failed 并关掉预开的窗。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { connectorsRuntimeSlot } from "../../providers/connectorsRuntimeSlot";
import type { ConnectAuthPort, ConnectAuthWindow } from "./useConnectConnector";
import { useDriveFilePicker } from "./useDriveFilePicker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc" } as OwnerSessionRef;
const PICKER_URL = `https://bot.test/connect/drive-picker#t=${"a".repeat(32)}.${"b".repeat(43)}`;

const mocks = vi.hoisted(() => ({
  startDrivePicker: vi.fn(),
  connections: vi.fn(),
}));

vi.mock("../../../infrastructure/client/connectorsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infrastructure/client/connectorsApi")>()),
  createConnectorsApi: () => mocks,
}));

const RUNTIME: ConnectorsRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
};

function mount(port: ConnectAuthPort) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: 0 }, queries: { retry: 0 } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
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
  return { ...renderHook(() => useDriveFilePicker(SESSION, port), { wrapper }), invalidate };
}

function popupPort(window: ConnectAuthWindow | null): ConnectAuthPort {
  return {
    kind: "popup",
    client: "web",
    openWindow: () => window,
    onCompletion: () => () => undefined,
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.startDrivePicker.mockResolvedValue(PICKER_URL);
});

describe("useDriveFilePicker", () => {
  it("web：同步开窗 → 拿到地址后在窗里导航 → picking；窗关了即回空闲并刷新连接", async () => {
    let closed = false;
    const window: ConnectAuthWindow = {
      navigate: vi.fn(),
      closed: () => closed,
      close: vi.fn(),
    };
    const { result, invalidate } = mount(popupPort(window));
    act(() => result.current.pick("c1"));
    expect(result.current.phase).toEqual({ kind: "starting", connectionId: "c1" });
    await waitFor(() => expect(result.current.phase.kind).toBe("picking"));
    expect(mocks.startDrivePicker).toHaveBeenCalledWith("c1", "web");
    expect(window.navigate).toHaveBeenCalledWith(PICKER_URL);
    closed = true;
    await waitFor(() => expect(result.current.phase.kind).toBe("idle"), { timeout: 3_000 });
    expect(invalidate).toHaveBeenCalled();
  });

  it("web 弹窗被拦 → blocked；再点 reopen 用同一个地址开", async () => {
    const opened: ConnectAuthWindow = { navigate: vi.fn(), closed: () => false, close: vi.fn() };
    let next: ConnectAuthWindow | null = null;
    const port: ConnectAuthPort = {
      kind: "popup",
      client: "web",
      openWindow: () => next,
      onCompletion: () => () => undefined,
    };
    const { result } = mount(port);
    act(() => result.current.pick("c1"));
    await waitFor(() => expect(mocks.startDrivePicker).toHaveBeenCalled());
    expect(result.current.phase.kind).toBe("blocked");
    next = opened;
    act(() => result.current.reopen());
    expect(opened.navigate).toHaveBeenCalledWith(PICKER_URL);
    expect(result.current.phase.kind).toBe("picking");
  });

  it("mobile：认证会话结束 → 回空闲并刷新连接；拿地址失败 → failed", async () => {
    const openSession = vi.fn().mockResolvedValue({ kind: "returned", code: null });
    const port: ConnectAuthPort = { kind: "session", client: "mobile", openSession };
    const { result, invalidate } = mount(port);
    act(() => result.current.pick("c1"));
    await waitFor(() => expect(openSession).toHaveBeenCalledWith(PICKER_URL));
    await waitFor(() => expect(result.current.phase.kind).toBe("idle"));
    expect(invalidate).toHaveBeenCalled();
    expect(mocks.startDrivePicker).toHaveBeenCalledWith("c1", "mobile");

    mocks.startDrivePicker.mockRejectedValueOnce(new ConnectorsApiError("unknown"));
    act(() => result.current.pick("c1"));
    await waitFor(() =>
      expect(result.current.phase).toEqual({ kind: "failed", connectionId: "c1" }),
    );
  });
});
