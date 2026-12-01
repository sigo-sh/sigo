import { MessageChannel } from "node:worker_threads";

import { subscribeTerminal } from "@sigo/terminal-host/client";
import type { TerminalPasteMode } from "@sigo/terminal-view";
import { expect, test, vi } from "vitest";

import { createLatencyTracer } from "../dev-hud/latency-trace.ts";
import { environmentClient } from "../environment/environment-api.ts";
import { HostInput } from "./host-control.ts";
import { SceneInput } from "./scene-input.ts";
import { InputFlow } from "./terminal-input-flow.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

test.each([
  ["场景交接队列", "plain", "bracketed"],
  ["接管前队列", "bracketed", "plain"],
] as const)("%s：快照改变 DEC 2004 后不发送之前包装的粘贴", async (queue, before, after) => {
  const controller = new AbortController();
  const setError = vi.fn();
  const flow = new InputFlow({
    viewport: () => null,
    panel: () => null,
    visible: () => true,
    setError,
    setUndelivered: vi.fn(),
    setNotice: vi.fn(),
    syncControl: vi.fn(),
  });
  const viewer: ViewerConnection = {
    client: environmentClient({ via: "local", environmentId: "paste-queue" }),
    signal: controller.signal,
    visible: true,
    visibilityRevision: 1,
    requestedVisibility: true,
    disconnect() {},
    observeSize() {},
    pendingInput: [],
  };
  const { port1, port2 } = new MessageChannel();
  port2.once("message", (message: unknown) => {
    if (message && typeof message === "object" && "id" in message)
      port2.postMessage({ kind: "guarded-paste-ready", id: message.id });
  });
  const subscription = subscribeTerminal(
    port1,
    { coreId: "00000000-0000-4000-8000-000000000001", address: "t1" },
    { frame() {}, end() {} },
  );
  const host = new HostInput(subscription, createLatencyTracer({ enabled: false }), {
    accepted() {},
    unsent() {},
    controlLost() {},
  });
  host.take({ cols: 80, rows: 24 }, "test");
  let mode: TerminalPasteMode = before;
  const paste = { mode: before, currentMode: () => mode };
  const bytes = before === "bracketed" ? "\x1b[200~hello\x1b[201~" : "hello";
  let pendingCount = 0;
  try {
    await new Promise<void>((resolve) => port1.once("message", () => resolve()));
    if (queue === "场景交接队列") {
      viewer.host = host;
      const scene = new SceneInput(
        {
          scope: "测试",
          tabId: undefined,
          generation: 1,
          from: "旧空间",
          fromTabId: undefined,
          fromReady: true,
          target: "新空间",
          signal: controller.signal,
        },
        controller.signal,
        () => {},
      );
      scene.hold(bytes, () => flow.sendRaw(viewer, bytes, undefined, undefined, paste));
      mode = after;
      scene.commit();
      scene.commit();
    } else {
      flow.sendRaw(viewer, bytes, undefined, undefined, paste);
      pendingCount = viewer.pendingInput.length;
      mode = after;
      for (const pending of viewer.pendingInput.splice(0))
        flow.send(viewer, host, pending.value, pending.trace, pending.event, pending.paste);
    }
    expect(pendingCount).toBe(queue === "接管前队列" ? 1 : 0);
    expect(host.sent).toBe(0);
    expect(setError).toHaveBeenCalledWith("未能粘贴。终端粘贴模式已变化，请重试。");
    viewer.host = host;
    const retry = after === "bracketed" ? "\x1b[200~new\x1b[201~" : "new";
    flow.sendRaw(viewer, retry, undefined, undefined, { mode: after, currentMode: () => mode });
    expect(host.sent).toBe(1);
  } finally {
    host.settleUnconfirmedPastes();
    subscription();
    port1.close();
    port2.close();
    controller.abort();
  }
});
