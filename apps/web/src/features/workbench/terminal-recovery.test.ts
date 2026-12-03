import { afterEach, describe, expect, it, vi } from "vitest";

import { environmentClient } from "../environment/environment-api.ts";
import { HostInput, type HostInputEvent } from "./host-control.ts";
import { InputFlow, isRecoveryInputBlocked } from "./terminal-input-flow.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

function makeFlow() {
  return new InputFlow({
    viewport: () =>
      ({
        clientWidth: 800,
        clientHeight: 600,
      }) as HTMLDivElement,
    panel: () => null,
    visible: () => true,
    setError: vi.fn(),
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
}

function makeViewer(overrides: Partial<ViewerConnection> = {}): ViewerConnection {
  return {
    client: environmentClient({ via: "local", environmentId: "recovery-test" }),
    signal: new AbortController().signal,
    visible: true,
    visibilityRevision: 1,
    requestedVisibility: true,
    sessionGeneration: 2,
    recoveryGate: true,
    disconnect: vi.fn(),
    observeSize: vi.fn(),
    pendingInput: [],
    ...overrides,
  };
}

function makeHostInput() {
  const sent: string[] = [];
  const host = new HostInput(
    {
      pause() {},
      resume() {},
      cell() {},
      take() {
        return 1;
      },
      release() {},
      resize() {},
      focus() {},
      input() {
        sent.push("input");
        return 1;
      },
      key(event: { code: string }) {
        sent.push(event.code);
        return 1;
      },
      mouse() {
        return 1;
      },
    } as unknown as ConstructorParameters<typeof HostInput>[0],
    {
      begin: () => undefined,
      mark: () => {},
      abandon: () => {},
      settleCore: () => {},
      echo: () => [],
      painted: () => {},
    } as unknown as ConstructorParameters<typeof HostInput>[1],
    {
      accepted: () => {},
      unsent: () => {},
      controlLost: () => {},
    },
  );
  return { host, sent };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("终端恢复输入门控、接管仲裁与代次保护", () => {
  it("恢复期间在新代次首帧与本次输入权就绪前严格拦截输入，不发送也不排队", () => {
    const flow = makeFlow();
    const acquire = vi.spyOn(flow, "acquire");
    const { host, sent } = makeHostInput();
    const viewer = makeViewer({ host });
    const press: HostInputEvent = { key: { code: "KeyA", mods: 0, action: "press" } };

    // 1. 首帧未渲染、控制未就绪：完全拦截。
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    flow.sendRaw(viewer, "a", undefined, press);
    expect(sent).toEqual([]);
    expect(viewer.pendingInput).toEqual([]);
    expect(acquire).not.toHaveBeenCalled();

    // 2. 仅首帧渲染完成，控制尚未就绪：继续拦截。
    viewer.painted = true;
    flow.settleRecoveryGate(viewer);
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    flow.sendRaw(viewer, "a", undefined, press);
    expect(sent).toEqual([]);
    expect(viewer.pendingInput).toEqual([]);

    // 3. 控制就绪为 self，但尚未确认本次接管回执与 Host active：继续拦截。
    viewer.control = { kind: "control", owner: "self", generation: "g2", streamId: "s2" };
    flow.settleRecoveryGate(viewer);
    expect(isRecoveryInputBlocked(viewer)).toBe(true);
    flow.sendRaw(viewer, "a", undefined, press);
    expect(sent).toEqual([]);

    // 4. 首帧 + 控制 + 回执 + Host 确认全部就绪：解除门控，此后输入送达。
    host.attached = true;
    host.confirmed = true;
    viewer.receipt = { receipt: "r2", generation: "g2" };
    flow.settleRecoveryGate(viewer);
    expect(isRecoveryInputBlocked(viewer)).toBe(false);
    flow.sendRaw(viewer, "a", undefined, press);
    expect(sent).toEqual(["KeyA"]);
  });

  it("自动恢复附着时若另一设备正持有输入权或窗口失焦，不抢走其他设备持有的输入权", () => {
    const flow = makeFlow();
    const acquire = vi.spyOn(flow, "acquire");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    const viewer = makeViewer({
      painted: true,
      terminal: {
        cellSize: { width: 8, height: 16 },
        cols: 80,
        rows: 24,
      } as unknown as NonNullable<ViewerConnection["terminal"]>,
      control: {
        kind: "control",
        owner: "other",
        holder: { kind: "device", name: "iPhone" },
        generation: "g5",
        streamId: "s2",
      },
    });

    // 自动恢复看到另一台设备正持有输入权：不抢权。
    flow.claim(viewer, { autoRecovery: true });
    expect(acquire).not.toHaveBeenCalled();

    // 另一设备无人持有，但窗口失焦：同样不抢权。
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    viewer.control = { kind: "control", owner: "none", generation: "g6", streamId: "s2" };
    flow.claim(viewer, { autoRecovery: true });
    expect(acquire).not.toHaveBeenCalled();
  });

  it("旧代次的控制事件被拒绝，无法覆盖新代次状态", () => {
    const flow = makeFlow();
    const viewer = makeViewer({
      sessionGeneration: 4,
      control: {
        kind: "control",
        owner: "self",
        generation: "g-new",
        streamId: "s-new",
      },
    });

    flow.applyControl(
      viewer,
      {
        kind: "control",
        owner: "other",
        holder: { kind: "device", name: "Old" },
        generation: "g-old",
        streamId: "s-old",
        visibilityRevision: 1,
      },
      3,
    );

    expect(viewer.control?.generation).toBe("g-new");
    expect(viewer.control?.owner).toBe("self");
  });

  it("可见性序号推进先于 applyControl 落地时忽略旧 revision，且恢复期收到新 revision 仍不抢他端输入权", () => {
    const flow = makeFlow();
    const acquire = vi.spyOn(flow, "acquire");
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    const viewer = makeViewer({
      painted: true,
      recoveryGate: false,
      pendingAutoRecovery: true,
      visibilityRevision: 1,
      terminal: {
        cellSize: { width: 8, height: 16 },
        cols: 80,
        rows: 24,
      } as unknown as NonNullable<ViewerConnection["terminal"]>,
    });

    // visibilityRevision: 0 落后于本端已上报的 revision: 1，必须忽略而不提前写入 viewer.control。
    flow.applyControl(viewer, {
      kind: "control",
      owner: "none",
      generation: "g0",
      streamId: "s-reconnected",
      visibilityRevision: 0,
    });
    expect(viewer.control).toBeUndefined();
    expect(acquire).not.toHaveBeenCalled();

    // 随后服务端确认 revision: 1 且另一端正持有输入权：消费 pendingAutoRecovery 且不抢权。
    flow.applyControl(viewer, {
      kind: "control",
      owner: "other",
      holder: { kind: "device", name: "iPhone" },
      generation: "g1",
      streamId: "s-reconnected",
      visibilityRevision: 1,
    });
    expect(viewer.control?.generation).toBe("g1");
    expect(viewer.pendingAutoRecovery).toBeUndefined();
    expect(acquire).not.toHaveBeenCalled();
  });
});
