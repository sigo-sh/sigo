// relay 端口（SIGLA-2248）：扩展经 relay 连进本用户专属 Unix socket。这里用 node:net 客户端扮演「relay + 扩展」，
// 只断言 RelayPort 的外部行为：分帧、按 id 配对、坏快照拒收、断开即 browser_unavailable、新连接顶旧连接。
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createRelayDecoder, encodeRelayMessage, type RelayRequest } from "../shared/relayProtocol";
import { RelayServer } from "./relayServer";

let counter = 0;
const servers: RelayServer[] = [];
const clients: Socket[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy();
  for (const server of servers.splice(0)) server.close();
});

async function setup(reply: (request: RelayRequest) => unknown) {
  counter += 1;
  const socketPath = join(
    tmpdir(),
    `sigla-relay-test-${String(process.pid)}-${String(counter)}.sock`,
  );
  const changes: boolean[] = [];
  const server = new RelayServer({
    socketPath,
    onConnection: (connected) => changes.push(connected),
  });
  servers.push(server);
  await server.listen();
  const client = await attach(socketPath, reply);
  await waitFor(() => server.connected());
  return { server, client, changes, socketPath };
}

function attach(socketPath: string, reply: (request: RelayRequest) => unknown): Promise<Socket> {
  return new Promise((resolve) => {
    const client = connect(socketPath, () => resolve(client));
    clients.push(client);
    const decode = createRelayDecoder();
    client.on("data", (chunk: Buffer) => {
      for (const message of decode(chunk)) {
        const response = reply(message as RelayRequest);
        if (response !== undefined) client.write(encodeRelayMessage(response));
      }
    });
  });
}

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const SNAPSHOT = {
  tabId: "9",
  url: "https://example.com/",
  title: "Example",
  capturedAt: "2026-11-11T00:00:00.000Z",
  text: "x".repeat(200_000),
};

describe("RelayServer（执行器 ↔ 扩展，SIGLA-2248）", () => {
  it("read：请求带 id 与 runId，大快照跨多个 chunk 也能拼回", async () => {
    const seen: RelayRequest[] = [];
    const { server } = await setup((request) => {
      seen.push(request);
      return { id: request.id, ok: true, result: SNAPSHOT };
    });
    expect(await server.read({ url: "https://example.com/", runId: "r1" })).toEqual({
      ok: true,
      snapshot: SNAPSHOT,
    });
    expect(seen).toEqual([{ id: 1, type: "read", url: "https://example.com/", runId: "r1" }]);
  });

  it("扩展回错误码原样透传；快照形状不对按 internal（多余字段不进上下文）", async () => {
    let mode: "error" | "bad" | "extra" = "error";
    const { server } = await setup((request) => {
      if (mode === "error") return { id: request.id, ok: false, error: "element_not_found" };
      if (mode === "bad") return { id: request.id, ok: true, result: { tabId: 1 } };
      return { id: request.id, ok: true, result: { ...SNAPSHOT, cookies: "secret" } };
    });
    expect(await server.read({ tabId: "9", runId: null })).toEqual({
      ok: false,
      error: "element_not_found",
    });
    mode = "bad";
    expect(await server.read({ tabId: "9", runId: null })).toEqual({
      ok: false,
      error: "internal",
    });
    mode = "extra";
    expect(await server.read({ tabId: "9", runId: null })).toEqual({
      ok: true,
      snapshot: SNAPSHOT,
    });
  });

  it("没连 / 读到一半断开：browser_unavailable；连接状态回调先连后断", async () => {
    const { server, client, changes } = await setup(() => undefined);
    const pending = server.read({ tabId: "9", runId: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    client.destroy();
    expect(await pending).toEqual({ ok: false, error: "browser_unavailable" });
    expect(server.connected()).toBe(false);
    expect(await server.read({ tabId: "9", runId: null })).toEqual({
      ok: false,
      error: "browser_unavailable",
    });
    expect(changes).toEqual([true, false]);
  });

  it("新连接顶掉旧连接；tabUrl 与 close_run_tabs 走同一通道", async () => {
    const { server, socketPath } = await setup(() => undefined);
    const seen: string[] = [];
    await attach(socketPath, (request) => {
      seen.push(request.type);
      return {
        id: request.id,
        ok: true,
        result: request.type === "tab_url" ? "https://a.test/" : null,
      };
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await server.tabUrl("1")).toBe("https://a.test/");
    await server.closeRunTabs("r1");
    expect(seen).toEqual(["tab_url", "close_run_tabs"]);
  });
});
