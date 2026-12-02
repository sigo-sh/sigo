import { expect, it, vi } from "vitest";

import { environmentClient } from "../environment/environment-api.ts";
import type { HostInputEvent } from "./host-control.ts";
import { InputFlow } from "./terminal-input-flow.ts";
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
