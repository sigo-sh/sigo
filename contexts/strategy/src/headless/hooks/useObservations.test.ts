// @vitest-environment jsdom
// 观察点库 hooks（SIG-202）：有会话且屏需要数据才拉；「Update」成功后策略列表（版本变了）与库（「被谁用」变了）都失效重拉。
// 真 hook 跑在 `/testing` 的假 runtime 上（只摆要断言的 HTTP 端点）。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { StrategyApi } from "../../infrastructure/client/strategyApi";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
} from "../../testing/createTestStrategyRuntime";
import { StrategyRuntimeProvider } from "../providers/StrategyRuntimeProvider";
import { strategyKeys, strategyRootKey } from "./strategyQuery";
import {
  useCustomObservation,
  useCustomObservations,
  useUpdateStrategyObservations,
} from "./useObservations";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestStrategyOwnerSession();
const PLATFORM = createTestPlatformRuntime();
const ON = { display: true, data: true };
const OFF = { display: false, data: false };

function mount<T>(api: Partial<StrategyApi>, useHook: () => T) {
  const runtime = createTestStrategyRuntime({ api });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, PLATFORM)] },
      createElement(
        StrategyRuntimeProvider,
        { deps: runtime },
        createElement(QueryClientProvider, { client }, children),
      ),
    );
  const root = strategyRootKey(PLATFORM.network.getCurrentNetwork(), runtime, SESSION);
  return { client, root, hook: renderHook(useHook, { wrapper }) };
}

describe("观察点库 hooks", () => {
  it("屏失焦不拉；详情按修订分开缓存", async () => {
    const listObservations = vi.fn().mockResolvedValue([]);
    const getObservation = vi.fn().mockResolvedValue({ id: "o1", revision: 1 });
    mount({ listObservations }, () => useCustomObservations(SESSION, OFF));
    expect(listObservations).not.toHaveBeenCalled();

    const { hook } = mount({ getObservation }, () => useCustomObservation(SESSION, "o1", ON, 1));
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    expect(getObservation).toHaveBeenCalledWith("o1", 1);
  });

  it("Update 成功：策略列表与库都失效", async () => {
    const updateStrategyObservations = vi
      .fn()
      .mockResolvedValue({ version: { id: "v2" }, updates: [] });
    const { client, root, hook } = mount({ updateStrategyObservations }, () =>
      useUpdateStrategyObservations(SESSION),
    );
    const keys = [
      strategyKeys.strategies(root),
      strategyKeys.observations(root),
      strategyKeys.observation(root, "o1", "latest"),
    ];
    for (const key of keys) client.setQueryData(key, {});

    await act(() => hook.result.current.mutateAsync({ scriptId: "s1", observationIds: ["o1"] }));
    expect(updateStrategyObservations).toHaveBeenCalledWith("s1", ["o1"]);
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
