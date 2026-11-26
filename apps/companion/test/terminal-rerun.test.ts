import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { CoreSessions } from "@sigo/environment/server";
import { TerminalControl } from "@sigo/terminals/server";
import { afterEach, expect, test } from "vitest";

import { handleWorkbenchApi, TerminalReruns } from "../src/http.ts";

// 重新运行（SIGO-110，SIGO-97 review A2/A7）经 handleWorkbenchApi 打 core 协议替身：
// 要能接管才放行；旧终端仍在布局才起新终端；换布局时旧终端已不在就收回新终端；同一个旧终端的并发请求
// 只起一个；换好后旧的已结束记录被移出目录。真实 core 见 tooling/tests/pane-states.spec.ts。

const REFERENCE = { environmentId: "env-1", coreId: "core-1", address: "t1" };

interface FakeTerminal {
  address: string;
  state: "live" | "finished";
  argv: string[];
}

class FakeCore {
  readonly server: Server;
  terminals: FakeTerminal[] = [
    { address: "t1", state: "finished", argv: ["/bin/sh", "-c", "exit 3"] },
  ];
  layout = { version: 1, value: layoutShowing("t1") as object | null };
  readonly calls: string[] = [];
  #next = 2;
  /** 下一次 terminal.run 回复前执行（卡住它，或在这时改布局）。 */
  beforeRun: (() => Promise<void>) | undefined;

  constructor() {
    this.server = createServer((socket) => {
      socket.on("error", () => {});
      createInterface({ input: socket }).on("line", async (line) => {
        const { id, method, params } = JSON.parse(line);
        const reply = (result: unknown) =>
          socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
        const fail = (kind: string) =>
          socket.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id,
              error: { code: 1, message: kind, data: { kind } },
            }) + "\n",
          );
        if (method !== "hello")
          this.calls.push(`${method}${params?.terminal ? ` ${params.terminal}` : ""}`);
        const terminal = this.terminals.find(({ address }) => address === params?.terminal);
        if (method === "hello") reply({ core: { id: "core-1" }, generation: 1 });
        else if (method === "terminal.list") reply({ terminals: this.terminals });
        else if (method === "terminal.get") {
          if (!terminal) return fail("not_found");
          reply({ ...terminal, cwd: "/work", name: null, labels: {}, keep: false });
        } else if (method === "terminal.run") {
          const run = this.beforeRun;
          this.beforeRun = undefined;
          await run?.();
          const address = `t${this.#next++}`;
          this.terminals.push({ address, state: "live", argv: params.argv });
          reply({ address });
        } else if (method === "terminal.kill") {
          if (!terminal) return fail("not_found");
          reply({ ...terminal });
        } else if (method === "terminal.rm") {
          if (!terminal) return fail("not_found");
          this.terminals = this.terminals.filter((item) => item !== terminal);
          reply({ removed: terminal.address });
        } else if (method === "doc.get") reply(this.layout);
        else if (method === "doc.set") {
          if (params.version !== this.layout.version) return fail("conflict");
          this.layout = { version: params.version + 1, value: params.value };
          reply({ version: this.layout.version });
        }
      });
    });
  }
}

function layoutShowing(terminal: string) {
  return {
    spaces: [
      {
        id: "sp-a",
        name: "A",
        folder: "",
        tabs: [
          {
            id: "tb-a",
            root: {
              id: "tb-a",
              type: "row",
              children: [{ id: "p-a", type: "block", content: { terminal } }],
            },
          },
        ],
      },
    ],
  };
}

let root: string | undefined;
let core: FakeCore | undefined;
let http: HttpServer | undefined;

afterEach(async () => {
  http?.close();
  core?.server.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function start({ mayControl = true } = {}) {
  root = mkdtempSync(join(tmpdir(), "sigo-rerun-"));
  const socket = join(root, "core.sock");
  core = new FakeCore();
  core.server.listen(socket);
  await once(core.server, "listening");
  const coreSessions = new CoreSessions([socket]);
  const options = {
    coreSessions,
    environmentId: "env-1",
    terminalControl: new TerminalControl(coreSessions, "env-1"),
    reruns: new TerminalReruns(coreSessions, "env-1"),
  };
  http = createHttpServer((request, response) => {
    void handleWorkbenchApi(request, response, options, {
      controlScopeId: "scope",
      mayControl: () => mayControl,
      holder: () => ({ kind: "computer" }),
      active: () => true,
      authorize: () => undefined,
      watch: () => () => {},
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  if (!address || typeof address !== "object") throw new Error("no port");
  const rerun = async () => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/terminal/rerun`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference: REFERENCE }),
    });
    return { status: response.status, body: await response.json() };
  };
  return { core, rerun };
}

test("不能接管的一方被拒：403 control_denied，不起新终端", async () => {
  const { core, rerun } = await start({ mayControl: false });
  expect(await rerun()).toEqual({ status: 403, body: { error: "control_denied" } });
  expect(core.calls.filter((call) => call.startsWith("terminal.run"))).toEqual([]);
});

test("窗格换成新终端，旧的已结束记录移出目录", async () => {
  const { core, rerun } = await start();
  expect(await rerun()).toEqual({ status: 200, body: { address: "t2" } });
  expect(core.layout).toEqual({ version: 2, value: layoutShowing("t2") });
  expect(core.terminals.map(({ address }) => address)).toEqual(["t2"]);
});

test("同一个旧终端的并发请求只起一个新终端，都拿到同一个地址", async () => {
  const { core, rerun } = await start();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let arrived!: () => void;
  const running = new Promise<void>((resolve) => (arrived = resolve));
  core.beforeRun = async () => {
    arrived();
    await held;
  };
  const first = rerun();
  await running;
  const second = rerun();
  // 第二个请求到达环境之后才放开 run：两个请求确实重叠。
  await new Promise((resolve) => setTimeout(resolve, 100));
  release();
  expect(await Promise.all([first, second])).toEqual([
    { status: 200, body: { address: "t2" } },
    { status: 200, body: { address: "t2" } },
  ]);
  expect(core.calls.filter((call) => call.startsWith("terminal.run"))).toHaveLength(1);
  expect(core.layout.value).toEqual(layoutShowing("t2"));
  // 已经换过的旧终端再请求：不在布局里了，不再起新终端。
  expect(await rerun()).toEqual({ status: 404, body: { error: "terminal_unavailable" } });
  expect(core.calls.filter((call) => call.startsWith("terminal.run"))).toHaveLength(1);
});

test("旧终端已不在布局：404，不起新终端", async () => {
  const { core, rerun } = await start();
  core.layout = { version: 1, value: layoutShowing("t9") };
  expect(await rerun()).toEqual({ status: 404, body: { error: "terminal_unavailable" } });
  expect(core.calls.filter((call) => call.startsWith("terminal.run"))).toEqual([]);
  expect(core.terminals.map(({ address }) => address)).toEqual(["t1"]);
});

test("起新终端期间显示旧终端的窗格被关掉：收回新终端，布局不动，旧记录保留", async () => {
  const { core, rerun } = await start();
  core.beforeRun = async () => {
    core.layout = { version: 2, value: { spaces: [] } };
  };
  expect(await rerun()).toEqual({ status: 404, body: { error: "terminal_unavailable" } });
  expect(core.layout).toEqual({ version: 2, value: { spaces: [] } });
  expect(core.terminals.map(({ address }) => address)).toEqual(["t1"]);
  expect(core.calls).toContain("terminal.rm t2");
});
