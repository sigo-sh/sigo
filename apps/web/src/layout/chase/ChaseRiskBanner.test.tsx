// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PerpsChaseRunnerContext } from "@sigla/perps/testing";
import { RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { SpotChaseRunnerContext } from "@sigla/spot/testing";
import { restoreAllHiddenWarnings } from "@sigla/trade-settings";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";
import { act, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { ChaseRiskBanner } from "./ChaseRiskBanner";

let perpStatuses: string[] = [];
let spotStatuses: string[] = [];

/**
 * perps / spot 两侧都走真会话 hook：替身 runner 只给它们读的两口（订阅 + 会话快照）。
 * 快照按状态数组身份缓存——`useSyncExternalStore` 要求未变时返回同一引用；`chaseId` 逐条唯一（perps 侧按它合并历史）。
 */
function fakeRunner<T>(prefix: string, statuses: () => string[]): T {
  let snapshot: { readonly statuses: string[]; readonly sessions: unknown[] } | null = null;
  return {
    subscribe: () => () => undefined,
    sessionsSnapshot: () => {
      const current = statuses();
      if (snapshot?.statuses !== current) {
        snapshot = {
          statuses: current,
          sessions: current.map((status, i) => ({
            chaseId: `${prefix}-${i}`,
            createdAt: i,
            status,
          })),
        };
      }
      return snapshot.sessions;
    },
  } as unknown as T;
}
const perpRunner = fakeRunner<
  NonNullable<Parameters<typeof PerpsChaseRunnerContext.Provider>[0]["value"]>
>("perp", () => perpStatuses);
const spotRunner = fakeRunner<
  NonNullable<Parameters<typeof SpotChaseRunnerContext.Provider>[0]["value"]>
>("spot", () => spotStatuses);

const originalNetwork = platformRuntime.network.getCurrentNetwork();

/** 横幅经 `usePlatformRuntime()` 读网络：绑壳的平台运行时（过渡期即包住 kernel `networkConfig` 的同一对象）。 */
function banner() {
  return (
    <RuntimeRegistryProvider create={() => [bindPlatformRuntime()]}>
      <PerpsChaseRunnerContext.Provider value={perpRunner}>
        <SpotChaseRunnerContext.Provider value={spotRunner}>
          <ChaseRiskBanner />
        </SpotChaseRunnerContext.Provider>
      </PerpsChaseRunnerContext.Provider>
    </RuntimeRegistryProvider>
  );
}

function clearHiddenWarningsOnBothNetworks(): void {
  act(() => {
    restoreAllHiddenWarnings("testnet");
    restoreAllHiddenWarnings("mainnet");
  });
}

describe("ChaseRiskBanner", () => {
  beforeEach(() => {
    perpStatuses = [];
    spotStatuses = [];
    clearHiddenWarningsOnBothNetworks();
  });

  afterEach(() => {
    platformRuntime.network.switchNetwork(originalNetwork);
  });

  it("任一 context 有 active 会话时显示简短横幅，可展开完整说明，最后一个结束后隐藏", async () => {
    const view = render(banner());
    expect(screen.queryByRole("status")).toBeNull();

    perpStatuses = ["active"];
    view.rerender(banner());
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toContain(
      "Chase is running in this tab. Keep it open.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const details = await screen.findByRole("dialog", { name: "Chase" });
    expect(details.textContent).toContain(
      "Any remaining order stays in Open Orders and can still fill.",
    );
    expect(details.textContent).toContain(
      "Terminate stops chasing and cancels the remaining order.",
    );
    fireEvent.keyDown(details, { key: "Escape" });

    spotStatuses = ["active"];
    view.rerender(banner());
    expect(screen.getAllByRole("status")).toHaveLength(1);

    perpStatuses = ["completed"];
    spotStatuses = ["stopped"];
    view.rerender(banner());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("可隐藏横幅不占用 role=alert 强制态", () => {
    perpStatuses = ["active"];
    render(banner());

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Hide this warning" })).toBeTruthy();
  });

  it("点关闭后横幅消失；恢复全部后重新出现", () => {
    platformRuntime.network.switchNetwork("testnet");
    perpStatuses = ["active"];
    const view = render(banner());

    fireEvent.click(screen.getByRole("button", { name: "Hide this warning" }));
    expect(screen.queryByTestId("chase-risk-banner")).toBeNull();

    act(() => restoreAllHiddenWarnings("testnet"));
    view.rerender(banner());
    expect(screen.getByTestId("chase-risk-banner")).toBeTruthy();
  });

  it("在 testnet 隐藏后，mainnet 的横幅照常显示", () => {
    platformRuntime.network.switchNetwork("testnet");
    perpStatuses = ["active"];
    const view = render(banner());
    fireEvent.click(screen.getByRole("button", { name: "Hide this warning" }));
    expect(screen.queryByTestId("chase-risk-banner")).toBeNull();

    // 切网 = 整页 reload（ADR-0019）：卸载后在新网络下重挂载。
    view.unmount();
    platformRuntime.network.switchNetwork("mainnet");
    render(banner());

    expect(screen.getByTestId("chase-risk-banner")).toBeTruthy();
  });
});
