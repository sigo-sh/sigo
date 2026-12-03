import type { TerminalSubscription } from "@sigo/terminal-host/client";
import type { TerminalControlEvent } from "@sigo/terminals/contract";
import ky from "ky";
import { afterEach, describe, expect, test, vi } from "vitest";

import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import * as environmentApi from "../environment/environment-api.ts";
import { HostInput } from "./host-control.ts";
import { InputFlow, isRecoveryInputBlocked } from "./terminal-input-flow.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

function makeSubscription(): {
  subscription: TerminalSubscription;
  sent: Uint8Array[];
  takes: number;
} {
  let seq = 0;
  const sent: Uint8Array[] = [];
  let takes = 0;
  const subscription: TerminalSubscription = {
    take: () => {
      takes += 1;
      return takes;
    },
    release: () => undefined,
    resize: () => undefined,
    input: (bytes: Uint8Array) => {
      sent.push(bytes);
      seq += 1;
      return seq;
    },
    key: () => {
      seq += 1;
      return seq;
    },
    mouse: () => {
      seq += 1;
      return seq;
    },
    focus: () => undefined,
    pause: () => undefined,
    resume: () => undefined,
    cell: () => undefined,
    history: () => undefined,
    selection: () => undefined,
    search: () => undefined,
    dispose: () => undefined,
  } as unknown as TerminalSubscription;
  return {
    subscription,
    sent,
    get takes() {
      return takes;
    },
  };
}

function makeViewer(overrides: Partial<ViewerConnection> = {}): {
  viewer: ViewerConnection;
  sent: Uint8Array[];
  getTakes: () => number;
} {
  const controller = new AbortController();
  const sub = makeSubscription();
  const host = new HostInput(sub.subscription, latencyTracer(), {
    accepted: () => undefined,
    unsent: () => undefined,
    controlLost: () => undefined,
  });
  const viewer: ViewerConnection = {
    client: {
      target: { via: "local", environmentId: "env-1" },
      api: ky.create({ retry: 0 }),
      connection: undefined,
      keyScope: "local",
    },
    signal: controller.signal,
    sessionGeneration: 2,
    recoveryGate: true,
    visible: true,
    visibilityRevision: 0,
    requestedVisibility: true,
    disconnect: () => controller.abort(),
    observeSize: () => undefined,
    pendingInput: [],
    host,
    ...overrides,
  };
  return { viewer, sent: sub.sent, getTakes: () => sub.takes };
}

function makeFlow() {
  const viewport = document.createElement("div");
  Object.defineProperty(viewport, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(viewport, "clientHeight", { value: 480, configurable: true });
  const panel = document.createElement("div");
  const flow = new InputFlow({
    viewport: () => viewport,
    panel: () => panel,
    visible: () => true,
    setError: () => undefined,
    setUndelivered: () => undefined,
    setNotice: () => undefined,
    syncControl: () => undefined,
  });
  return { flow, viewport, panel };
}

describe("单窗格断流恢复与输入权门控（SIGO-262）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("恢复态在首帧未渲染完成或未取得输入权前严禁放行输入，就绪后解除门控并精确放行", () => {
    const { viewer, sent } = makeViewer({ painted: false });
    const { flow } = makeFlow();

    // 1. 首帧未就绪：被门控拦截，不能发送也不能入队。
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    flow.sendRaw(viewer, "EARLY");
    expect(sent).toHaveLength(0);
    expect(viewer.pendingInput).toHaveLength(0);

    // 2. 收到控制事件且首帧就绪，但尚未拿到本次输入权（receipt / host.confirmed 未齐）：继续拦截。
    const control: TerminalControlEvent = {
      kind: "control",
      streamId: "s-new",
      generation: "g-2",
      owner: "none",
      viewers: [],
      visibilityRevision: 0,
    };
    flow.applyControl(viewer, control, 2);
    viewer.painted = true;
    flow.settleRecoveryGate(viewer);
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    flow.sendRaw(viewer, "NO_LEASE");
    expect(sent).toHaveLength(0);

    // 3. 取得本次输入权（receipt + host.confirmed + writable）：解除门控，输入精确放行。
    viewer.host!.take({ cols: 80, rows: 24 }, "g-2");
    viewer.host!.onHostControl("active");
    viewer.receipt = { generation: "g-2", receipt: "r-2" };
    flow.settleRecoveryGate(viewer);
    expect(viewer.recoveryGate).toBe(false);
    expect(isRecoveryInputBlocked(viewer)).toBe(false);

    flow.sendRaw(viewer, "OK");
    expect(sent).toHaveLength(1);
    expect(new TextDecoder().decode(sent[0])).toBe("OK");
  });

  test("拒绝旧代次控制事件，绝不覆写新代次的连接状态", () => {
    const { viewer } = makeViewer({ sessionGeneration: 5 });
    const { flow } = makeFlow();
    const staleEvent: TerminalControlEvent = {
      kind: "control",
      streamId: "s-old",
      generation: "g-1",
      owner: "self",
      viewers: [],
      visibilityRevision: 0,
    };
    flow.applyControl(viewer, staleEvent, 4);
    expect(viewer.control).toBeUndefined();

    const currentEvent: TerminalControlEvent = {
      kind: "control",
      streamId: "s-new",
      generation: "g-5",
      owner: "none",
      viewers: [],
      visibilityRevision: 0,
    };
    flow.applyControl(viewer, currentEvent, 5);
    expect(viewer.control).toEqual(currentEvent);
  });

  test("另一台设备正持有输入权时，自动恢复（autoRecovery）遵循 ADR-0016 接管仲裁不抢权", () => {
    const { viewer, getTakes } = makeViewer({
      painted: true,
      sessionGeneration: 3,
      recoveryGate: true,
    });
    const { flow } = makeFlow();
    const spyHasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    try {
      const otherHeld: TerminalControlEvent = {
        kind: "control",
        streamId: "s-3",
        generation: "g-3",
        owner: "other",
        holder: { kind: "device", name: "iPhone" },
        viewers: [],
        visibilityRevision: 0,
      };
      flow.applyControl(viewer, otherHeld, 3);
      flow.claim(viewer, { autoRecovery: true });
      // 自动恢复绝不主动发起 take 抢占对方输入权，同时解除恢复门控允许用户主动输入时走隐式接管。
      expect(getTakes()).toBe(0);
      expect(viewer.recoveryGate).toBe(false);
    } finally {
      spyHasFocus.mockRestore();
    }
  });

  test("owner=none 恢复首次接管失败后不卡死输入：首帧已就绪时用户主动按键重试接管，取权确认后解除 recoveryGate 并送出输入（Spec C3）", async () => {
    const { viewer, sent } = makeViewer({
      painted: true,
      sessionGeneration: 4,
      recoveryGate: true,
      terminal: {
        cellSize: { width: 8, height: 16 },
        cols: 80,
        rows: 24,
      } as unknown as NonNullable<ViewerConnection["terminal"]>,
    });
    const { flow } = makeFlow();
    const control: TerminalControlEvent = {
      kind: "control",
      streamId: "s-4",
      generation: "g-4",
      owner: "none",
      viewers: [],
      visibilityRevision: 0,
    };
    flow.applyControl(viewer, control, 4);

    let call = 0;
    const takeSpy = vi.spyOn(environmentApi, "takeTerminalControl").mockImplementation(async () => {
      call += 1;
      if (call === 1) {
        throw new Error("transient failure");
      }
      // 模拟 Host 本地通道确认 active 后 Companion 返回回执
      viewer.host!.onHostControl("active");
      return { generation: "g-4", receipt: "r-4" };
    });

    // 1. 恢复首次自动接管失败：recoveryGate 仍保持拦截，不送出任何字节。
    await flow.acquire(viewer);
    expect(takeSpy).toHaveBeenCalledTimes(1);
    expect(viewer.recoveryGate).toBe(true);
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    expect(sent).toHaveLength(0);

    // 2. 用户主动按键：应触发接管重试，待取权确认后解除 recoveryGate 并精确发出按键。
    flow.sendRaw(viewer, "RETRY");
    await vi.waitFor(() => {
      expect(takeSpy).toHaveBeenCalledTimes(2);
      expect(viewer.recoveryGate).toBe(false);
    });
    expect(sent).toHaveLength(1);
    expect(new TextDecoder().decode(sent[0])).toBe("RETRY");
  });
});
