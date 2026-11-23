// 壳级失焦闸的三信号 → 两根轴（ADR-0130 决策 1，语义承 ADR-0115）。
//
// 这里锁的是**映射本身**：sheet 盖满只压 display、失焦与后台压到底。压错一格的后果很具体——
// 开一个 sheet 就撤订阅，白白 unsub/resub 一轮，还把手上的快照打成 stale。
// sheet 这一路读「实际盖满」而不是「开着」（ADR-0148）：半高 sheet 背后的页面看得见，必须保持实时。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { ScreenDemandBoundary } from "./ScreenDemandBoundary";
import { useScreenDemand } from "./screenDemandContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const native = vi.hoisted(() => ({
  appState: "active" as string,
  focused: true,
  sheetOccluding: false,
  listeners: new Set<(state: string) => void>(),
}));

vi.mock("../../ui", async () => ({
  useIsSheetOccludingScreen: () => native.sheetOccluding,
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return native.appState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      native.listeners.add(listener);
      return { remove: () => native.listeners.delete(listener) };
    },
  },
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => native.focused }));

function Probe() {
  return createElement("Probe", {
    demand: useScreenDemand(),
  });
}

async function renderBoundary() {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <ScreenDemandBoundary>
        <Probe />
      </ScreenDemandBoundary>,
    ),
  );
  const read = () =>
    renderer.container.queryAll((node) => node.type === "Probe")[0]!.props as {
      demand: MarketDataDemand;
    };
  return { renderer, read };
}

describe("ScreenDemandBoundary", () => {
  beforeEach(() => {
    native.appState = "active";
    native.focused = true;
    native.sheetOccluding = false;
    native.listeners.clear();
  });

  it("聚焦 + 前台 + 无遮挡：两样都要", async () => {
    const { renderer, read } = await renderBoundary();
    expect(read().demand).toEqual({ display: true, data: true });
    await act(async () => renderer.unmount());
  });

  it("sheet 盖满：只停展示，数据需求不变", async () => {
    native.sheetOccluding = true;
    const { renderer, read } = await renderBoundary();
    expect(read().demand).toEqual({ display: false, data: true });
    await act(async () => renderer.unmount());
  });

  it("失焦：两根轴一起落地——订阅与渲染都不要了", async () => {
    native.focused = false;
    const { renderer, read } = await renderBoundary();
    expect(read().demand).toEqual({ display: false, data: false });
    await act(async () => renderer.unmount());
  });

  it("App 进后台：与失焦同档，且 AppState 变化当场生效", async () => {
    const { renderer, read } = await renderBoundary();
    expect(read().demand.data).toBe(true);
    await act(async () => {
      native.appState = "background";
      for (const listener of [...native.listeners]) listener("background");
    });
    expect(read().demand).toEqual({ display: false, data: false });
    await act(async () => {
      native.appState = "active";
      for (const listener of [...native.listeners]) listener("active");
    });
    expect(read().demand).toEqual({ display: true, data: true });
    await act(async () => renderer.unmount());
  });

  it("三档都是模块级常量：同一档重渲不换身份（否则下游 effect 每帧重接线）", async () => {
    const { renderer, read } = await renderBoundary();
    const first = read().demand;
    await act(async () => {
      for (const listener of [...native.listeners]) listener("active");
    });
    expect(read().demand).toBe(first);
    await act(async () => renderer.unmount());
  });
});
