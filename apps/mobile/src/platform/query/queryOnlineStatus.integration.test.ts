// 接线测（ADR-0051 集成层）：真 `QueryClient`（吃真的 `mobileQueryDefaults`）+ 真 `QueryObserver`
// + 进程级 `onlineManager` 单例，只把 netinfo 换成可手动推状态的替身——验的正是这几个模块串起来
// 之后的行为。形态对称 `queryAppFocus.integration.test.ts`。
import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mobileQueryDefaults } from "./queryDefaults";
import { configureQueryOnlineStatus } from "./queryOnlineStatus";

const mocks = vi.hoisted(() => {
  type NetInfoListener = (state: { isConnected: boolean | null }) => void;
  return {
    configure: vi.fn(),
    addEventListener: vi.fn(),
    listeners: [] as NetInfoListener[],
    emit(isConnected: boolean | null) {
      mocks.listeners.forEach((listener) => listener({ isConnected }));
    },
  };
});

vi.mock("@react-native-community/netinfo", () => ({
  default: {
    configure: mocks.configure,
    addEventListener: (listener: (state: { isConnected: boolean | null }) => void) => {
      mocks.addEventListener();
      mocks.listeners.push(listener);
      return () => {
        mocks.listeners = mocks.listeners.filter((l) => l !== listener);
      };
    },
  },
}));

const mountedClients: QueryClient[] = [];

/**
 * `mount()` 不能省：联网恢复后的重取是 `QueryClient.mount()` 里那条 `onlineManager.subscribe`
 * 驱动的（生产里由 `QueryClientProvider` 代劳），没挂载的 client 收不到 online 事件。
 */
function createClient() {
  const queryClient = new QueryClient({ defaultOptions: mobileQueryDefaults });
  queryClient.mount();
  mountedClients.push(queryClient);
  return queryClient;
}

function observe(queryClient: QueryClient, queryFn: () => Promise<unknown>) {
  const observer = new QueryObserver(queryClient, { queryKey: ["sigla-714"], queryFn });
  return { observer, unsubscribe: observer.subscribe(() => undefined) };
}

beforeEach(() => {
  mocks.listeners = [];
  onlineManager.setOnline(true);
});

afterEach(() => {
  mountedClients.splice(0).forEach((queryClient) => {
    queryClient.unmount();
    queryClient.clear();
  });
  // onlineManager 是进程级单例——不复位会漏给后面的用例：online 态是一处，**上一个用例装的
  // setup 回调**是另一处（`mount()` 的 subscribe 会在无监听时重跑最后一次 setEventListener 的
  // setup，于是下个用例还没调 configure 就先长出一个 netinfo 监听）。两处都清。
  onlineManager.setEventListener(() => () => undefined);
  onlineManager.setOnline(true);
});

describe("configureQueryOnlineStatus", () => {
  it("订阅 netinfo 前先配可达性探测：configure 会重建全局 state，后置会让已挂监听失效（SIG-50 R8）", () => {
    configureQueryOnlineStatus(createClient());
    expect(mocks.configure).toHaveBeenCalled();
    expect(mocks.configure.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.addEventListener.mock.invocationCallOrder.at(-1)!,
    );
  });

  it("把 netinfo 桥进 onlineManager：断网 offline、恢复 online", () => {
    configureQueryOnlineStatus(createClient());

    mocks.emit(false);
    expect(onlineManager.isOnline()).toBe(false);

    mocks.emit(true);
    expect(onlineManager.isOnline()).toBe(true);
  });

  it("isConnected 为 null（尚未判定）按在线处理——判错成离线会让整个 App 一个请求都不发", () => {
    configureQueryOnlineStatus(createClient());

    mocks.emit(null);
    expect(onlineManager.isOnline()).toBe(true);
  });

  it("断网时不发请求（挂起而不是打出去再重试三轮）", async () => {
    const queryClient = createClient();
    configureQueryOnlineStatus(queryClient);
    mocks.emit(false);

    const queryFn = vi.fn().mockResolvedValue("ok");
    const { observer, unsubscribe } = observe(queryClient, queryFn);
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().fetchStatus).toBe("paused");
    });
    unsubscribe();

    expect(queryFn).not.toHaveBeenCalled();
  });

  it("恢复联网后自动重取（挂起的那一发接着跑）", async () => {
    const queryClient = createClient();
    configureQueryOnlineStatus(queryClient);
    mocks.emit(false);

    const queryFn = vi.fn().mockResolvedValue("ok");
    const { unsubscribe } = observe(queryClient, queryFn);
    expect(queryFn).not.toHaveBeenCalled();

    mocks.emit(true);
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(1);
    });
    unsubscribe();
  });

  it("已有数据的读在断网往返后重取一次（refetchOnReconnect × staleTime 0）", async () => {
    const queryClient = createClient();
    configureQueryOnlineStatus(queryClient);
    mocks.emit(true);

    const queryFn = vi.fn().mockResolvedValue("ok");
    const { unsubscribe } = observe(queryClient, queryFn);
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(1);
    });

    mocks.emit(false);
    mocks.emit(true);
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });
    unsubscribe();
  });
});
