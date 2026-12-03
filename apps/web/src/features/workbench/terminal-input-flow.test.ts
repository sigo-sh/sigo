import { expect, it, vi } from "vitest";

import { environmentClient } from "../environment/environment-api.ts";
import { HostInput, type HostInputEvent } from "./host-control.ts";
import { InputFlow, REDRAW_RESTORE_MS } from "./terminal-input-flow.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

it("接管条件尚未就绪时，排队按下的松开跟在同一队列且不触发接管", () => {
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError: vi.fn(),
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  const acquire = vi.spyOn(flow, "acquire");
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "pending-key" }),
    signal: new AbortController().signal,
    visible: true,
    visibilityRevision: 1,
    requestedVisibility: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
  };
  const press: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "press" } };
  const repeat: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "repeat" } };
  const release: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "release" } };

  flow.sendRaw(viewer, "", undefined, release);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "a", undefined, press);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "", undefined, release);
  flow.sendRaw(viewer, "a", undefined, repeat);
  flow.sendRaw(viewer, "", undefined, release);

  expect(acquire).toHaveBeenCalledTimes(1);
  expect(viewer.pendingInput).toEqual([
    { value: "a", event: press },
    { value: "a", event: repeat },
    { value: "", event: release },
  ]);
});

it("等待视口排版的注意力意图在别人接管时失效", () => {
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError: vi.fn(),
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "resize" }),
    signal: new AbortController().signal,
    visible: true,
    visibilityRevision: 0,
    requestedVisibility: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
    attendOnResize: true,
    control: { kind: "control", owner: "none", generation: "g1", streamId: "s" },
  };
  flow.applyControl(viewer, {
    kind: "control",
    owner: "other",
    holder: { kind: "computer" },
    generation: "g2",
    streamId: "s",
  });
  expect(viewer.attendOnResize).toBeFalsy();
});

it("区分输入结果未知（unknown）与未发送（unsent），并拦截旧会话代次的控制事件", () => {
  const errors: string[] = [];
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError: (update) => {
      const next = typeof update === "function" ? update(errors.at(-1) ?? "") : update;
      errors.push(next);
    },
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "outcome-distinguish" }),
    signal: new AbortController().signal,
    sessionGeneration: 2,
    visible: true,
    visibilityRevision: 0,
    requestedVisibility: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
  };

  flow.report(viewer, "unsent", "x");
  expect(errors.at(-1)).toBe("输入没有发出。");

  flow.report(viewer, "unknown", "y");
  expect(errors.at(-1)).toBe("输入结果未知，请先核对终端。");

  // 旧代次控制事件不得改写新会话控制状态。
  flow.applyControl(
    viewer,
    {
      kind: "control",
      owner: "other",
      holder: { kind: "computer" },
      generation: "g-old",
      streamId: "s-old",
    },
    1,
  );
  expect(viewer.control).toBeUndefined();
});

function redrawFixture(canWrite: boolean) {
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError: vi.fn(),
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  // 只替换重绘会碰到的两个方法；其余私有状态不参与。
  const host: HostInput = Object.create(HostInput.prototype);
  vi.spyOn(host, "canWrite").mockReturnValue(canWrite);
  const sizes: { cols: number; rows: number }[] = [];
  vi.spyOn(host, "resize").mockImplementation((grid) => {
    sizes.push({ cols: grid.cols, rows: grid.rows });
  });
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "redraw" }),
    signal: new AbortController().signal,
    visible: true,
    visibilityRevision: 1,
    requestedVisibility: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
    host,
    targetGrid: { cols: 80, rows: 24 },
  };
  return { flow, viewer, sizes };
}

it("持有输入权时重绘先缩一行，隔一段时间再改回，目标尺寸不变", () => {
  vi.useFakeTimers();
  try {
    const { flow, viewer, sizes } = redrawFixture(true);

    expect(flow.redraw(viewer)).toBe(true);
    // 两次尺寸不能连着发：程序只会收到一次合并的 SIGWINCH，读到的仍是原尺寸。
    expect(sizes).toEqual([{ cols: 80, rows: 23 }]);
    vi.advanceTimersByTime(REDRAW_RESTORE_MS);
    expect(sizes).toEqual([
      { cols: 80, rows: 23 },
      { cols: 80, rows: 24 },
    ]);
    expect(viewer.targetGrid).toEqual({ cols: 80, rows: 24 });
  } finally {
    vi.useRealTimers();
  }
});

it("单行终端重绘改成两行再改回", () => {
  vi.useFakeTimers();
  try {
    const { flow, viewer, sizes } = redrawFixture(true);
    viewer.targetGrid = { cols: 40, rows: 1 };

    expect(flow.redraw(viewer)).toBe(true);
    vi.advanceTimersByTime(REDRAW_RESTORE_MS);
    expect(sizes).toEqual([
      { cols: 40, rows: 2 },
      { cols: 40, rows: 1 },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("等待改回期间窗格换了尺寸或连接结束，不再改回旧尺寸", () => {
  vi.useFakeTimers();
  try {
    const resized = redrawFixture(true);
    resized.flow.redraw(resized.viewer);
    resized.viewer.targetGrid = { cols: 100, rows: 30 };
    vi.advanceTimersByTime(REDRAW_RESTORE_MS);
    expect(resized.sizes).toEqual([{ cols: 80, rows: 23 }]);

    const controller = new AbortController();
    const ended = redrawFixture(true);
    ended.viewer.signal = controller.signal;
    ended.flow.redraw(ended.viewer);
    controller.abort();
    vi.advanceTimersByTime(REDRAW_RESTORE_MS);
    expect(ended.sizes).toEqual([{ cols: 80, rows: 23 }]);
  } finally {
    vi.useRealTimers();
  }
});

it("没有输入权或不可见时不重绘，也不改尺寸", () => {
  const readOnly = redrawFixture(false);
  expect(readOnly.flow.canRedraw(readOnly.viewer)).toBe(false);
  expect(readOnly.flow.redraw(readOnly.viewer)).toBe(false);
  expect(readOnly.sizes).toEqual([]);

  const hidden = redrawFixture(true);
  hidden.viewer.visible = false;
  expect(hidden.flow.redraw(hidden.viewer)).toBe(false);
  expect(hidden.sizes).toEqual([]);
});
