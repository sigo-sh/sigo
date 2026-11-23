// @vitest-environment jsdom
// 连接代号（SIGLA-1656 / 1814）：离屏解除就绪，回到屏上换新一代；以事件载荷为准，合并 App 前后台与屏焦点。
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { BotRuntime, BotVisibility } from "../../infrastructure/client/botRuntime";
import { BotRuntimeProvider } from "../providers/BotRuntimeProvider";
import { useConnectionGeneration } from "./useBotChat";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function source(initial = true) {
  let visible = initial;
  const listeners = new Set<(v: boolean) => void>();
  const vis: BotVisibility = {
    isVisible: () => visible,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {
    vis,
    emit: (v: boolean) => {
      visible = v;
      for (const l of listeners) l(v);
    },
    count: () => listeners.size,
  };
}

function setup() {
  const app = source();
  const screen = source();
  let n = 0;
  const runtime: BotRuntime = {
    botOrigin: () => "https://bot.test",
    readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "t" }),
    settleRejectedSession: () => Promise.resolve("cleared"),
    visibility: app.vis,
    randomId: () => `mount-${String(++n)}`,
    threadReplica: null,
    replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
    homeSnapshot: null,
  };
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(BotRuntimeProvider, { deps: runtime }, children);
  const hook = renderHook(() => useConnectionGeneration(screen.vis), { wrapper });
  return { app, screen, hook };
}

describe("useConnectionGeneration", () => {
  it("初始就绪；mountId 来自注入的 randomId", () => {
    const { hook } = setup();
    expect(hook.result.current).toMatchObject({ mountId: "mount-1", generation: 0, armed: true });
  });

  it("进后台 / 失焦即解除就绪；双方都回来才换新一代", async () => {
    const { app, screen, hook } = setup();
    await act(async () => app.emit(false));
    expect(hook.result.current.armed).toBe(false);
    await act(async () => screen.emit(false));
    await act(async () => app.emit(true));
    expect(hook.result.current.armed).toBe(false); // 屏仍不在眼前
    await act(async () => screen.emit(true));
    expect(hook.result.current).toMatchObject({ armed: true, generation: 1 });
  });

  it("重复的可见事件不重复换代；卸载取消订阅", async () => {
    const { app, screen, hook } = setup();
    await act(async () => screen.emit(true));
    expect(hook.result.current.generation).toBe(0);
    hook.unmount();
    expect(app.count()).toBe(0);
    expect(screen.count()).toBe(0);
  });
});
