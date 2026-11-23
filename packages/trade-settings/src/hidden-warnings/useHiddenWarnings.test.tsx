// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { NetworkConfig, type Network } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { configureTradeSettingsStorage, tradeSettingsStore } from "../store/tradeSettingsStore";
import { CHASE_BROWSER_LIFECYCLE_WARNING } from "./hiddenWarnings";
import {
  hideWarning,
  restoreAllHiddenWarnings,
  useHiddenWarningCount,
  useHideWarning,
  useIsWarningHidden,
} from "./useHiddenWarnings";

function persistedHiddenWarnings(): unknown {
  return JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}").state?.hiddenWarnings;
}

/** 绑一个锁在 `network` 上的平台运行时——读侧 hook 的网络段只从这里来。 */
function runtimeWrapper(network: Network) {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  const platform = createTestPlatformRuntime({ network: config });
  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        {children}
      </RuntimeRegistryProvider>
    );
  };
}

describe("hidden warnings store wiring", () => {
  beforeEach(async () => {
    localStorage.clear();
    await configureTradeSettingsStorage(localStorage);
  });

  it("隐藏后以带 network 段的键落进 sigla-trade-settings", () => {
    hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);

    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([
      "testnet:chase.browserLifecycle@*",
    ]);
    expect(persistedHiddenWarnings()).toEqual(["testnet:chase.browserLifecycle@*"]);
  });

  it("读侧按注入的平台运行时网络判定：testnet 上的隐藏在 mainnet 运行时下仍算可见", () => {
    act(() => hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING));

    const onTestnet = renderHook(() => useIsWarningHidden(CHASE_BROWSER_LIFECYCLE_WARNING), {
      wrapper: runtimeWrapper("testnet"),
    });
    const onMainnet = renderHook(() => useIsWarningHidden(CHASE_BROWSER_LIFECYCLE_WARNING), {
      wrapper: runtimeWrapper("mainnet"),
    });

    expect(onTestnet.result.current).toBe(true);
    expect(onMainnet.result.current).toBe(false);
  });

  it("隐藏条数按注入的平台运行时网络计", () => {
    act(() => {
      hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    });

    expect(
      renderHook(() => useHiddenWarningCount(), { wrapper: runtimeWrapper("testnet") }).result
        .current,
    ).toBe(1);
    expect(
      renderHook(() => useHiddenWarningCount(), { wrapper: runtimeWrapper("mainnet") }).result
        .current,
    ).toBe(0);
  });

  it("useHideWarning 绑定注入的平台运行时网络：调用方不再自己取网络", () => {
    restoreAllHiddenWarnings("testnet");
    restoreAllHiddenWarnings("mainnet");
    const { result } = renderHook(() => useHideWarning(), { wrapper: runtimeWrapper("mainnet") });

    act(() => result.current(CHASE_BROWSER_LIFECYCLE_WARNING));

    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([
      "mainnet:chase.browserLifecycle@*",
    ]);
  });

  it("恢复全部只清传入网络的隐藏", () => {
    hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    hideWarning("mainnet", CHASE_BROWSER_LIFECYCLE_WARNING);

    restoreAllHiddenWarnings("mainnet");

    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([
      "testnet:chase.browserLifecycle@*",
    ]);
  });

  it("「设置」tab 重置同样只清传入网络的隐藏", () => {
    hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);
    hideWarning("mainnet", CHASE_BROWSER_LIFECYCLE_WARNING);

    tradeSettingsStore.getState().resetTab("feature", "mainnet");

    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([
      "testnet:chase.browserLifecycle@*",
    ]);
  });

  it("隐藏态只有集合这一个真相源——store 里不存第二个 boolean", () => {
    hideWarning("testnet", CHASE_BROWSER_LIFECYCLE_WARNING);

    const booleanFields = Object.entries(tradeSettingsStore.getState()).filter(
      ([name, value]) => typeof value === "boolean" && /warning/i.test(name),
    );

    expect(booleanFields).toEqual([]);
  });

  it("持久化里的脏键在 rehydrate 时被丢弃", async () => {
    localStorage.setItem(
      "sigla-trade-settings",
      JSON.stringify({
        state: { hiddenWarnings: ["chase.browserLifecycle@*", "testnet:nope@*"] },
        version: 0,
      }),
    );

    await tradeSettingsStore.persist.rehydrate();

    expect(tradeSettingsStore.getState().hiddenWarnings).toEqual([]);
  });
});
