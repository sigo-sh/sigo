import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingSigner } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { ChaseRunnerProvider, perpsRuntimeSlot, useChaseRunner } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  stopAll: vi.fn(),
  subscribeFailures: vi.fn(
    (_listener: (notice: { chaseId: string; reason: string }) => void) => () => undefined,
  ),
  subscribeTerminated: vi.fn((_listener: (notice: { chaseId: string }) => void) => () => undefined),
  /** 会话查得到 = 「已存在的会话被中断」；查不到 = 启动期失败（发起方已自己报过）。 */
  getSession: vi.fn(
    (_chaseId: string) => ({ status: "stopped" }) as { status: string } | undefined,
  ),
  runner: null as {
    stopAll: () => void;
    get: unknown;
    subscribeFailures: unknown;
    subscribeTerminated: unknown;
    sessionsSnapshot: () => readonly never[];
    subscribe: () => () => void;
  } | null,
  /** 账户切换前置闸里此刻登记着的 runner。 */
  registered: new Set<unknown>(),
  gateKind: "Ready" as "Ready" | "NotReady" | "NeedsEnableTrading" | "Resolving",
  address: "0x00000000000000000000000000000000000000aa" as string | undefined,
  network: "testnet" as string,
  notify: vi.fn(),
  hapticError: vi.fn(),
  appStateListeners: [] as Array<(state: string) => void>,
}));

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
vi.mock("../../../boot/platformRuntime", () => ({
  platformRuntime: { network: { getCurrentNetwork: () => mocks.network } },
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/auth/accountSwitchGuards", () => ({
  registerChaseRunner: (runner: unknown) => {
    mocks.registered.add(runner);
    return () => mocks.registered.delete(runner);
  },
}));
vi.mock("../../../platform/haptics/haptics", () => ({ hapticError: mocks.hapticError }));
// 稳定引用：i18n 进了 failure 订阅 effect 的依赖，每次渲染换新对象会让订阅反复重建。
// `_` 照搬真实 lingui 签名：`msg` 宏产出 `{id, message}` 描述符时取 `message`，裸串直出。
const stableLingui = {
  i18n: {
    _: (idOrDescriptor: string | { message: string }) =>
      typeof idOrDescriptor === "string" ? idOrDescriptor : idOrDescriptor.message,
  },
};
vi.mock("@lingui/react", () => ({ useLingui: () => stableLingui }));

const { MobileChaseLifecycle, useChaseLifecycle } = await import("./MobileChaseLifecycle");

/**
 * 停机映射的被测对象是壳的 `useChaseLifecycle(runner)`：runner 按壳自己声明的 `ChaseLifecycleRunner`
 * 端口给替身（观测 stopAll / 回放 failure / terminated 通知）；`MobileChaseLifecycle` 接真
 * `ChaseRunnerProvider` 的那一层由文件末的登记用例覆盖。
 */
function Lifecycle({ runner }: { readonly runner: typeof mocks.runner }) {
  useChaseLifecycle(runner as Parameters<typeof useChaseLifecycle>[0]);
  return null;
}

/**
 * 真 `useMasterAddress` / `useTradingGateKind`：会话 master = `mocks.address`，写意图门 kind = `mocks.gateKind`。
 * 值经 props 传、`MobileChaseLifecycle` 每次由根元素新建：React Compiler 会把读模块级 mocks 的组件输出记忆化，
 * 只靠重渲染根拿不到新值。
 */
function Session({
  address,
  gateKind,
  signer,
  children,
}: {
  readonly address: string | undefined;
  readonly gateKind: typeof mocks.gateKind;
  readonly signer?: TradingSigner;
  readonly children: ReactNode;
}) {
  return (
    <TestAccountProvider account={(address ?? null) as Address | null} signer={signer}>
      <TradingWriteIntentAdapterProvider
        gateKind={gateKind}
        guard={() => gateKind === "Ready"}
        requestEnableTrading={() => undefined}
        connect={() => undefined}
      >
        {children}
      </TradingWriteIntentAdapterProvider>
    </TestAccountProvider>
  );
}

function tree() {
  return (
    <Session address={mocks.address} gateKind={mocks.gateKind}>
      <Lifecycle runner={mocks.runner} />
    </Session>
  );
}

function mount() {
  const root = createRoot();
  act(() => root.render(tree()));
  return root;
}

function emitAppState(state: string) {
  act(() => {
    for (const listener of [...mocks.appStateListeners]) listener(state);
  });
}

beforeEach(() => {
  mocks.stopAll.mockClear();
  mocks.notify.mockClear();
  mocks.hapticError.mockClear();
  mocks.subscribeTerminated.mockClear();
  mocks.appStateListeners = [];
  mocks.gateKind = "Ready";
  mocks.address = "0x00000000000000000000000000000000000000aa";
  mocks.network = "testnet";
  mocks.getSession.mockReset();
  mocks.getSession.mockReturnValue({ status: "stopped" });
  mocks.runner = {
    stopAll: mocks.stopAll,
    get: mocks.getSession,
    subscribeFailures: mocks.subscribeFailures,
    subscribeTerminated: mocks.subscribeTerminated,
    sessionsSnapshot: () => [],
    subscribe: () => () => undefined,
  };
  mocks.registered.clear();
});

describe("MobileChaseLifecycle", () => {
  it("前台可交易时不停任何会话", () => {
    mount();
    expect(mocks.stopAll).not.toHaveBeenCalled();
  });

  it("App 退到后台就停掉本地循环", () => {
    mount();
    emitAppState("background");
    expect(mocks.stopAll).toHaveBeenCalledTimes(1);
  });

  it("短暂 inactive（控制中心 / 来电 / 系统弹窗）不停——JS 还在跑，停了会白白孤儿化 resting 腿", () => {
    mount();
    emitAppState("inactive");
    expect(mocks.stopAll).not.toHaveBeenCalled();
    // 真离开前台时 iOS 必然在 inactive 之后再发 background，所以不漏事件。
    emitAppState("background");
    expect(mocks.stopAll).toHaveBeenCalledTimes(1);
  });

  it("回到前台不自动恢复（不再触发任何 runner 动作）", () => {
    mount();
    emitAppState("background");
    mocks.stopAll.mockClear();
    emitAppState("active");
    expect(mocks.stopAll).not.toHaveBeenCalled();
  });

  it("失去交易能力（登出 / 未授权）停掉循环", () => {
    const root = mount();
    mocks.gateKind = "NotReady";
    act(() => root.render(tree()));
    expect(mocks.stopAll).toHaveBeenCalledTimes(1);
  });

  it("切账号停掉循环", () => {
    const root = mount();
    mocks.address = "0x00000000000000000000000000000000000000bb";
    act(() => root.render(tree()));
    expect(mocks.stopAll).toHaveBeenCalledTimes(1);
  });

  it("切网络停掉循环", () => {
    const root = mount();
    mocks.network = "mainnet";
    act(() => root.render(tree()));
    expect(mocks.stopAll).toHaveBeenCalledTimes(1);
  });

  it("身份不变的重渲染不误停", () => {
    const root = mount();
    act(() => root.render(tree()));
    expect(mocks.stopAll).not.toHaveBeenCalled();
  });

  it("启动期失败不由本处播报（发起方已报，且 runner 内部理由是未翻译的开发者英文）", () => {
    let emit: ((notice: { chaseId: string; reason: string }) => void) | undefined;
    mocks.subscribeFailures.mockImplementation((listener) => {
      emit = listener;
      return () => undefined;
    });
    // 启动期失败没有 session：`failStartup` 删掉 startup 且从不建 session。
    mocks.getSession.mockReturnValue(undefined);
    mount();
    act(() => emit?.({ chaseId: "c1", reason: "Chase startup was interrupted" }));
    expect(mocks.notify).not.toHaveBeenCalled();
    // 不播报也就不震——触觉严格跟着真出 toast 的分支走（SIGLA-641）。
    expect(mocks.hapticError).not.toHaveBeenCalled();
  });

  it("已存在会话被中断时，失败通知落到交易 toast", () => {
    let emit: ((notice: { chaseId: string; reason: string }) => void) | undefined;
    mocks.subscribeFailures.mockImplementation((listener) => {
      emit = listener;
      return () => undefined;
    });
    mount();
    act(() => emit?.({ chaseId: "c1", reason: "Post only order would have immediately matched" }));
    expect(mocks.notify).toHaveBeenCalledWith(
      "Post only order would have immediately matched.",
      "error",
    );
    // 会话被中断走 interrupted 档（iOS Warning）：单子没被拒，是会话停了（SIGLA-641）。
    expect(mocks.hapticError).toHaveBeenCalledExactlyOnceWith("interrupted");
  });

  it("腿被外部终止时播报成功 toast，不接触觉（SIGLA-1316）", () => {
    let emit: ((notice: { chaseId: string }) => void) | undefined;
    mocks.subscribeTerminated.mockImplementation((listener) => {
      emit = listener;
      return () => undefined;
    });
    mount();
    act(() => emit?.({ chaseId: "c1" }));

    expect(mocks.notify).toHaveBeenCalledWith("Chase order terminated", "success");
    expect(mocks.hapticError).not.toHaveBeenCalled();
  });

  it("runner 登记给账户切换前置闸（数活跃会话、确认后统一停机），卸载即注销（SIGLA-1437）", async () => {
    // 真 `ChaseRunnerProvider` 跑在 fake perps runtime + 测试 signer 上：登记的是它建出的那个 runner。
    const address = mocks.address as Address;
    const signer = createTestTradingSigner({ accountAddress: address });
    const perps = createTestPerpsRuntime();
    function RunnerProbe() {
      return createElement("RunnerProbe", { runner: useChaseRunner() });
    }
    const root = createRoot();
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, perps)]}>
            <Session address={address} gateKind="Ready" signer={signer}>
              <ChaseRunnerProvider>
                <MobileChaseLifecycle />
                <RunnerProbe />
              </ChaseRunnerProvider>
            </Session>
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
    const provided = root.container.queryAll((node) => node.type === "RunnerProbe")[0]?.props
      .runner as unknown;
    expect(provided).toBeTruthy();
    expect([...mocks.registered]).toEqual([provided]);
    await act(async () => root.unmount());
    expect(mocks.registered.size).toBe(0);
  });
});
