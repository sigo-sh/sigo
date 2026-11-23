// @vitest-environment jsdom
// 策略脚本 hooks（SIGLA-1978）：有会话且屏需要数据才拉；写操作成功后按子树失效（回测 → 历史 + 配额；部署操作 → 部署 + 策略列表
// + 配额）；换会话（revision 变）不复用旧缓存。HTTP 客户端换成替身，只看缓存行为。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type {
  StrategyOwnerSession,
  StrategyRuntime,
} from "../../infrastructure/client/strategyRuntime";
import { StrategyRuntimeProvider } from "../providers/StrategyRuntimeProvider";
import { strategyKeys, strategyRootKey } from "./strategyQuery";
import { useBacktestHistory, useRunBacktest } from "./useBacktests";
import { useBotDeployments } from "./useBotDeployments";
import { useStopDeployment } from "./useDeployments";
import { useDeleteStrategy, useRenameStrategy, useStrategies, useStrategy } from "./useStrategies";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  deleteStrategy: vi.fn(),
  getStrategy: vi.fn(),
  listBacktests: vi.fn(),
  listStrategies: vi.fn(),
  renameStrategy: vi.fn(),
  runBacktest: vi.fn(),
  stopDeployment: vi.fn(),
}));

vi.mock("../../infrastructure/client/strategyApi", () => ({
  createStrategyApi: () => mocks,
}));

const SESSION = {
  userId: "u1",
  walletAddress: "0xabc",
  revision: 1,
} as StrategyOwnerSession;

const RUNTIME: StrategyRuntime = {
  strategyOrigin: () => "https://strategy.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "t" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
};

const PLATFORM = createTestPlatformRuntime();

const ON = { display: true, data: true };
const OFF = { display: false, data: false };

function mount<T>(useHook: () => T) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, PLATFORM)] },
      createElement(
        StrategyRuntimeProvider,
        { deps: RUNTIME },
        createElement(QueryClientProvider, { client }, children),
      ),
    );
  return { client, hook: renderHook(useHook, { wrapper }) };
}

const root = strategyRootKey(PLATFORM.network.getCurrentNetwork(), RUNTIME, SESSION);
const isInvalidated = (client: QueryClient, key: readonly unknown[]) =>
  client.getQueryState(key)?.isInvalidated ?? false;

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("读：有会话且屏需要数据才拉", () => {
  it("屏失焦 / 没会话：不发请求；都满足：拉一次", async () => {
    mocks.listStrategies.mockResolvedValue([]);
    mount(() => useStrategies(SESSION, OFF));
    mount(() => useStrategies(null, ON));
    expect(mocks.listStrategies).not.toHaveBeenCalled();

    const { hook } = mount(() => useStrategies(SESSION, ON));
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    expect(mocks.listStrategies).toHaveBeenCalledTimes(1);
  });

  it("revision 进 key：同钱包重新登录后不复用旧会话的缓存", () => {
    expect(
      strategyRootKey(PLATFORM.network.getCurrentNetwork(), RUNTIME, { ...SESSION, revision: 2 }),
    ).not.toEqual(root);
  });
});

describe("写：成功后按子树失效", () => {
  it("改名刷新策略列表、详情、部署与观察点", async () => {
    const scriptId = "s1";
    const keys = [
      strategyKeys.strategies(root),
      strategyKeys.strategiesOfBot(root, "bot"),
      strategyKeys.botStrategies(root, "bot"),
      strategyKeys.strategy(root, scriptId),
      strategyKeys.observation(root, "o1", "latest"),
      strategyKeys.deployments(root),
    ];
    const { client, hook } = mount(() => useRenameStrategy(SESSION));
    for (const key of keys) client.setQueryData(key, {});
    client.setQueryData(strategyKeys.quota(root), {});
    mocks.renameStrategy.mockResolvedValue({ id: scriptId, name: "After" });

    await act(() => hook.result.current.mutateAsync({ scriptId, name: "After" }));
    expect(mocks.renameStrategy).toHaveBeenCalledWith(scriptId, "After");
    for (const key of keys) expect(isInvalidated(client, key)).toBe(true);
    expect(isInvalidated(client, strategyKeys.quota(root))).toBe(false);
  });

  it("详情正挂着时删除：移除详情和历史，已删策略不重拉", async () => {
    const scriptId = "s1";
    const refreshed = [
      strategyKeys.strategies(root),
      strategyKeys.strategiesOfBot(root, "bot"),
      strategyKeys.botStrategies(root, "bot"),
      strategyKeys.strategy(root, "s2"),
      strategyKeys.observation(root, "o1", "latest"),
      strategyKeys.quota(root),
    ];
    mocks.getStrategy.mockResolvedValueOnce({ script: { id: scriptId } });
    mocks.listBacktests.mockResolvedValueOnce({ items: [], nextBefore: null });
    mocks.deleteStrategy.mockResolvedValue(undefined);
    const { client, hook } = mount(() => ({
      detail: useStrategy(SESSION, scriptId, ON),
      history: useBacktestHistory(SESSION, scriptId, {}, ON),
      remove: useDeleteStrategy(SESSION),
    }));
    for (const key of refreshed) client.setQueryData(key, {});
    await waitFor(() => {
      expect(hook.result.current.detail.isSuccess).toBe(true);
      expect(hook.result.current.history.isSuccess).toBe(true);
    });
    await act(() => hook.result.current.remove.mutateAsync(scriptId));
    await act(async () => hook.rerender());

    expect(mocks.deleteStrategy).toHaveBeenCalledWith(scriptId);
    expect(mocks.getStrategy).toHaveBeenCalledTimes(1);
    expect(mocks.listBacktests).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(strategyKeys.strategy(root, scriptId))).toBeUndefined();
    expect(
      client.getQueryData([...strategyKeys.backtestHistory(root, scriptId), null]),
    ).toBeUndefined();
    for (const key of refreshed) expect(isInvalidated(client, key)).toBe(true);
  });

  // 策略子树也失效：列表带「最新回测」（SIGLA-2186），按内容给运行配置的回测可能新建一份运行配置（SIGLA-1883），策略详情的
  // 运行配置不刷新，紧接着开模拟部署会以为还没回测过（SIGLA-1884 验收）。官方模板不动。
  it("发起回测：回测记录写进缓存，回测历史、配额与策略子树失效", async () => {
    mocks.runBacktest.mockResolvedValue({ backtest: { id: "b1" }, reused: false });
    const { client, hook } = mount(() => useRunBacktest(SESSION));
    const history = [...strategyKeys.backtestHistory(root, "s1"), null];
    client.setQueryData(history, { pages: [], pageParams: [] });
    client.setQueryData(strategyKeys.quota(root), {});
    client.setQueryData(strategyKeys.strategies(root), []);
    client.setQueryData(strategyKeys.templates(root), []);

    await act(() =>
      hook.result.current.mutateAsync({
        versionId: "v1",
        runConfigId: "r1",
        lookback: { amount: 1, unit: "months" },
      }),
    );

    expect(client.getQueryData(strategyKeys.backtest(root, "b1"))).toEqual({ id: "b1" });
    expect(isInvalidated(client, history)).toBe(true);
    expect(isInvalidated(client, strategyKeys.quota(root))).toBe(true);
    expect(isInvalidated(client, strategyKeys.strategies(root))).toBe(true);
    expect(isInvalidated(client, strategyKeys.templates(root))).toBe(false);
  });

  it("停止部署：部署子树、策略列表、配额失效；官方模板不动", async () => {
    mocks.stopDeployment.mockResolvedValue({ id: "d1", status: "stopped" });
    const { client, hook } = mount(() => useStopDeployment(SESSION));
    const list = [...strategyKeys.deployments(root), "list", "all"];
    client.setQueryData(list, { pages: [], pageParams: [] });
    client.setQueryData(strategyKeys.strategies(root), []);
    client.setQueryData(strategyKeys.quota(root), {});
    client.setQueryData(strategyKeys.templates(root), []);

    await act(() => hook.result.current.mutateAsync({ deploymentId: "d1", position: "keep" }));

    expect(mocks.stopDeployment).toHaveBeenCalledWith("d1", "keep");
    expect(isInvalidated(client, list)).toBe(true);
    expect(isInvalidated(client, strategyKeys.strategies(root))).toBe(true);
    expect(isInvalidated(client, strategyKeys.quota(root))).toBe(true);
    expect(isInvalidated(client, strategyKeys.templates(root))).toBe(false);
  });

  it("写失败：不失效任何缓存，错误交给调用方", async () => {
    mocks.stopDeployment.mockRejectedValue(new Error("NO_PRICE"));
    const { client, hook } = mount(() => useStopDeployment(SESSION));
    client.setQueryData(strategyKeys.quota(root), {});
    await act(async () => {
      await expect(hook.result.current.mutateAsync({ deploymentId: "d1" })).rejects.toThrow(
        "NO_PRICE",
      );
    });
    expect(isInvalidated(client, strategyKeys.quota(root))).toBe(false);
  });
});

describe("删 Bot 时的策略（SIGLA-2190）：归属这个 Bot 的策略里在跑的部署按需拉、可一起停止", () => {
  const run = (
    id: string,
    mode: "live" | "paper",
    status: "running" | "paused",
    returnPct: string,
  ) => ({
    deployment: { id, mode, status },
    returnPct,
    netPnl: "0",
    equity: "0",
    todayPnl: "0",
  });
  const LIST = {
    scripts: [
      {
        script: { id: "s1", name: "BTC trend rider" },
        activeRuns: [run("d1", "live", "running", "2.31"), run("d2", "paper", "paused", "-1.12")],
      },
      { script: { id: "s2", name: "ETH funding fade" }, activeRuns: [] },
    ],
    summary: {},
  };

  it("按这个 Bot 拉策略列表，取出在跑（运行中 + 暂停中）的部署：一个部署一行，连同计数", async () => {
    mocks.listStrategies.mockResolvedValue(LIST);
    const { hook } = mount(() => useBotDeployments(SESSION));

    const running = await hook.result.current.fetchRunning("b1");

    expect(mocks.listStrategies).toHaveBeenCalledWith({ botId: "b1" });
    expect(running.counts).toEqual({ deployments: 2, strategies: 1, live: 1 });
    expect(running.deployments).toEqual([
      {
        deploymentId: "d1",
        scriptId: "s1",
        scriptName: "BTC trend rider",
        mode: "live",
        status: "running",
        returnPct: "2.31",
      },
      {
        deploymentId: "d2",
        scriptId: "s1",
        scriptName: "BTC trend rider",
        mode: "paper",
        status: "paused",
        returnPct: "-1.12",
      },
    ]);
  });

  it("一起停止：实盘按平仓、模拟直接停，逐个停；停完策略列表与部署失效", async () => {
    mocks.listStrategies.mockResolvedValue(LIST);
    mocks.stopDeployment.mockResolvedValue({ status: "stopped" });
    const { client, hook } = mount(() => useBotDeployments(SESSION));
    client.setQueryData(strategyKeys.strategies(root), []);
    const running = await hook.result.current.fetchRunning("b1");

    await act(() => hook.result.current.stopAll.mutateAsync(running.deployments));

    expect(mocks.stopDeployment.mock.calls).toEqual([
      ["d1", "close"],
      ["d2", undefined],
    ]);
    expect(isInvalidated(client, strategyKeys.strategies(root))).toBe(true);
  });

  it("有一个停不了（实盘没平干净）：报错，后面的不再停", async () => {
    mocks.listStrategies.mockResolvedValue(LIST);
    mocks.stopDeployment.mockRejectedValueOnce(new Error("CLOSE_FAILED"));
    const { hook } = mount(() => useBotDeployments(SESSION));
    const running = await hook.result.current.fetchRunning("b1");

    await expect(
      act(() => hook.result.current.stopAll.mutateAsync(running.deployments)),
    ).rejects.toThrow("CLOSE_FAILED");
    expect(mocks.stopDeployment).toHaveBeenCalledTimes(1);
  });
});
