// 壳级常驻租约：当前交易对 + 持仓币的 activeAssetData 在 App 前台期间一直持有（不看 tab 焦点、
// 不看 sheet），进后台才释放。租约本身的 retain / 交接语义归 `@sigla/perps` 的 hook 单测，
// 这里只锁「壳把哪些币、按哪种需求交给它」。
import { act, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import { createTestPerpsRuntime, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { TradeCapacityLease } from "./TradeCapacityLease";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  appState: "active" as string,
  listeners: new Set<(state: string) => void>(),
  address: undefined as string | undefined,
}));

const USER = asAddress("0x1111111111111111111111111111111111111111");
/** 租约真身按 (coin, user) 持有 `activeAssetData`：断言落在 fake SDK 的活跃订阅上。 */
const ETH_LEASE_KEY = `activeAssetData:ETH:${USER}`;

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return state.appState;
    },
    addEventListener: (_: string, listener: (next: string) => void) => {
      state.listeners.add(listener);
      return { remove: () => state.listeners.delete(listener) };
    },
  },
}));
vi.mock("../auth/AuthGate", () => ({ useAuthedAddress: () => state.address }));

let runtime: TestPerpsRuntime;

/** 当前交易对走真 active-market 写口（全局单例 store），切到 ETH。 */
function SelectEth(): null {
  useEffect(() => selectPerpMarket("ETH"), []);
  return null;
}

async function renderLease() {
  const renderer = createRoot();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <SelectEth />
          <TradeCapacityLease />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 退订在微任务里排队（交接不抖动），冲一拍再断言。
  await act(async () => undefined);
  return renderer;
}

async function emit(next: string) {
  state.appState = next;
  await act(async () => state.listeners.forEach((listener) => listener(next)));
  await act(async () => undefined);
}

beforeEach(() => {
  state.appState = "active";
  state.listeners.clear();
  state.address = USER;
  runtime = createTestPerpsRuntime();
});

describe("TradeCapacityLease", () => {
  it("前台：以当前登录身份 + 当前交易对、只要数据的需求交给租约（持仓币由租约自己并入）", async () => {
    const renderer = await renderLease();

    expect(runtime.sdk.activeKeys()).toContain(ETH_LEASE_KEY);
    await act(async () => renderer.unmount());
  });

  it("inactive（Face ID / 系统弹窗）不释放", async () => {
    const renderer = await renderLease();

    await emit("inactive");
    expect(runtime.sdk.activeKeys()).toContain(ETH_LEASE_KEY);
    await act(async () => renderer.unmount());
  });

  it("进后台才释放，回前台重新持有", async () => {
    const renderer = await renderLease();

    await emit("background");
    expect(runtime.sdk.activeKeys()).not.toContain(ETH_LEASE_KEY);

    await emit("active");
    expect(runtime.sdk.activeKeys()).toContain(ETH_LEASE_KEY);
    await act(async () => renderer.unmount());
  });
});
