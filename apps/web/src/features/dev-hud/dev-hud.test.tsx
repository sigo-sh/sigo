import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DevHud } from "./dev-hud.tsx";
import { registerDevHudSection } from "./dev-hud-registry.ts";
import { latencyTracer, startDevHud, stopDevHud } from "./dev-hud-runtime.ts";

afterEach(() => {
  stopDevHud();
  localStorage.clear();
  vi.useRealTimers();
});

describe("开发悬浮面板", () => {
  it("开关没打开时不渲染，追踪也不分配 ID", () => {
    startDevHud();
    render(<DevHud />);
    expect(screen.queryByRole("complementary", { name: "开发面板" })).toBeNull();
    expect(latencyTracer().begin({}, 0)).toBeUndefined();
  });

  it("只认开关值 1，别的值都按关闭处理", () => {
    localStorage.setItem("sigo:dev-hud", "true");
    startDevHud();
    expect(latencyTracer().enabled).toBe(false);
  });

  it("打开后显示按键逐跳分布，后来注册的分区按顺序追加，注销后消失", async () => {
    vi.useFakeTimers();
    localStorage.setItem("sigo:dev-hud", "1");
    startDevHud();
    const pane = {};
    const tracer = latencyTracer();
    const trace = tracer.begin(pane, 100);
    tracer.mark(trace, "send", 101.5);
    tracer.settleCore(trace, 103);
    tracer.painted(tracer.echo(pane, 108), 116);

    render(<DevHud />);
    const unregister = registerDevHudSection({
      id: "host",
      title: "Host",
      order: 0,
      rows: () => [{ label: "版本", value: "0.1.0 · ghostty abc123" }],
    });
    await act(() => vi.advanceTimersByTimeAsync(300));

    const panel = screen.getByRole("complementary", { name: "开发面板" });
    expect(panel).toHaveTextContent("0.1.0 · ghostty abc123");
    expect(screen.getByRole("row", { name: /^paint/ })).toHaveTextContent("8.0");
    expect(screen.getByRole("row", { name: /^总计/ })).toHaveTextContent("16.0");
    // order 0 的 Host 排在内置的按键延迟分区之前。
    const titles = screen.getAllByRole("heading").map((heading) => heading.textContent);
    expect(titles.slice(0, 2)).toEqual(["Host", "按键延迟"]);

    unregister();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(panel).not.toHaveTextContent("0.1.0");
  });
});
