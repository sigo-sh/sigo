import { MessageChannel } from "node:worker_threads";

import { afterEach, describe, expect, it } from "vitest";

import { receiveTerminalHostGreeting } from "./client.ts";

const hello = {
  kind: "hello",
  protocol: 0,
  host: {
    version: "0.1.0",
    ghostty: {
      version: "1.3.2-dev",
      commit: "1e5cdb865807abc990181efb8ebfa9122955cce2",
      libVersion: "0.1.0-dev",
      optimize: "ReleaseFast",
    },
  },
};

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** 渲染端拿到的那一头（port1）和 Host 那一头（port2）。 */
function channel() {
  const created = new MessageChannel();
  channels.push(created);
  return created;
}

describe("渲染端接上终端 Host 端口", () => {
  it("收到 Host 的握手：Host 版本与锁定的 Ghostty 提交", async () => {
    const { port1, port2 } = channel();
    const greeting = receiveTerminalHostGreeting(port1);
    port2.postMessage(hello);
    expect(await greeting).toEqual(hello);
  });

  it("握手不合规时当作不可用，原因写明", async () => {
    const { port1, port2 } = channel();
    const greeting = receiveTerminalHostGreeting(port1);
    port2.postMessage({ kind: "hello", protocol: 99 });
    const result = await greeting;
    expect(result.kind).toBe("unavailable");
  });

  it("Host 迟迟不回握手时当作不可用", async () => {
    const { port1 } = channel();
    const result = await receiveTerminalHostGreeting(port1, { timeoutMs: 20 });
    expect(result).toEqual({ kind: "unavailable", reason: "终端 Host 20ms 内没有回握手" });
  });
});
