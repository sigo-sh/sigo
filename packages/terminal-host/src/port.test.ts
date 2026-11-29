import { EventEmitter, once } from "node:events";
import { MessageChannel } from "node:worker_threads";

import { describe, expect, it } from "vitest";

import { terminalHostGreetingSchema } from "./contract.ts";
import { serveTerminalHostConnections, serveTerminalHostPort } from "./port.ts";

const info = {
  version: "0.1.0",
  ghostty: {
    version: "1.3.2-dev",
    commit: "1e5cdb865807abc990181efb8ebfa9122955cce2",
    libVersion: "0.1.0-dev",
    optimize: "ReleaseFast",
  },
} as const;

/** 渲染端那一头收到的第一条消息，按线上结构校验。 */
async function firstMessage(serve: (port: MessageChannel["port1"]) => void) {
  const { port1, port2 } = new MessageChannel();
  serve(port1);
  const [data] = (await once(port2, "message")) as [unknown];
  port1.close();
  return terminalHostGreetingSchema.parse(data);
}

describe("终端 Host 端口", () => {
  it("接上端口后先报 Host 与 Ghostty 版本", async () => {
    const greeting = await firstMessage((port) =>
      serveTerminalHostPort(port, {
        kind: "loaded",
        source: "prebuilt",
        path: "/x.node",
        info,
      }),
    );
    expect(greeting).toEqual({ kind: "hello", protocol: 0, host: info });
  });

  it("原生模块不可用时如实告诉渲染端原因", async () => {
    const greeting = await firstMessage((port) =>
      serveTerminalHostPort(port, { kind: "unavailable", reason: "linux-x64 没有预编译包" }),
    );
    expect(greeting).toEqual({ kind: "unavailable", reason: "linux-x64 没有预编译包" });
  });
});

describe("Host 进程接受窗口连接", () => {
  it("主进程每转来一条端口，就在那条端口上握手；没带端口或不是 connect 的消息不理", async () => {
    const parent = new EventEmitter();
    serveTerminalHostConnections(parent, { kind: "unavailable", reason: "测试" });

    const ignored = new MessageChannel();
    parent.emit("message", { data: { kind: "connect" }, ports: [] });
    parent.emit("message", { data: { kind: "other" }, ports: [ignored.port1] });

    const windows = [new MessageChannel(), new MessageChannel()];
    const greetings = windows.map(async ({ port2 }) => {
      const [data] = (await once(port2, "message")) as [unknown];
      return terminalHostGreetingSchema.parse(data);
    });
    for (const { port1 } of windows)
      parent.emit("message", { data: { kind: "connect" }, ports: [port1] });
    expect(await Promise.all(greetings)).toEqual([
      { kind: "unavailable", reason: "测试" },
      { kind: "unavailable", reason: "测试" },
    ]);

    const silent = await Promise.race([
      once(ignored.port2, "message").then(() => "got message"),
      new Promise((resolve) => setTimeout(resolve, 50, "silent")),
    ]);
    expect(silent).toBe("silent");
    for (const channel of [ignored, ...windows]) {
      channel.port1.close();
      channel.port2.close();
    }
  });
});
