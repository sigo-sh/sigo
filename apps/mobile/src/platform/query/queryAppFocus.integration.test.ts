// 接线测（ADR-0051 集成层）：真 `QueryClient` + 真 `QueryObserver` + 进程级 `focusManager` 单例，
// 只把 RN 的 `AppState` 换成可手动触发的替身——验的就是这几个模块串起来之后的行为。
import { focusManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configureQueryAppFocus } from "./queryAppFocus";

const mocks = vi.hoisted(() => {
  type AppStateListener = (state: string) => void;
  return {
    appStateListeners: [] as AppStateListener[],
    emitAppState(state: string) {
      mocks.appStateListeners.forEach((listener) => listener(state));
    },
  };
});

vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.push(listener);
      return {
        remove: () => {
          mocks.appStateListeners = mocks.appStateListeners.filter((l) => l !== listener);
        },
      };
    },
  },
}));

const mountedClients: QueryClient[] = [];

/**
 * `mount()` 不能省：focus 重取是 `QueryClient.mount()` 里那条 `focusManager.subscribe` 驱动的
 * （生产里由 `QueryClientProvider` 代劳），没挂载的 client 收不到 focus 事件。
 */
function createClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.mount();
  mountedClients.push(queryClient);
  return queryClient;
}

beforeEach(() => {
  mocks.appStateListeners = [];
});

afterEach(() => {
  mountedClients.splice(0).forEach((queryClient) => {
    queryClient.unmount();
    queryClient.clear();
  });
  // focusManager 是进程级单例——不复位会漏给后面的用例：focus 态是一处，**上一个用例装的
  // setup 回调**是另一处（`mount()` 的 subscribe 会在无监听时重跑最后一次 setEventListener 的
  // setup，于是下个用例还没调 configure 就先长出一个 AppState 监听）。两处都清。
  focusManager.setEventListener(() => undefined);
  focusManager.setFocused(undefined);
});

describe("configureQueryAppFocus", () => {
  it("把 AppState 桥进 focusManager：后台 blur、回前台 focus", () => {
    configureQueryAppFocus(createClient());

    mocks.emitAppState("background");
    expect(focusManager.isFocused()).toBe(false);

    mocks.emitAppState("active");
    expect(focusManager.isFocused()).toBe(true);
  });

  it("iOS 的 inactive（通知中心 / 来电浮层）按未聚焦处理", () => {
    configureQueryAppFocus(createClient());

    mocks.emitAppState("inactive");
    expect(focusManager.isFocused()).toBe(false);
  });
});
