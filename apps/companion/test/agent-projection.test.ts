import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { CoreSessions } from "@sigo/environment/server";
import { encodeFrame, FRAME_KIND } from "@sigo/hc-rpc";
import { InboxMarks } from "@sigo/notifications/server";
import { arrangeInbox, type TerminalInbox } from "@sigo/terminals/contract";
import { AgentProjection, type InboxProjectionOrigin } from "@sigo/terminals/server";
import { afterEach, expect, test } from "vitest";

// Agent 投影经 core 协议替身验证：快照加增量、事件缺字段时补读 terminal.get、missed 换快照、
// 订阅断开后从新快照恢复且不残留旧条目。替身按 herdr-core 0.1.22 隔离实测的线上形状回复。

interface FakeTerminal {
  address: string;
  name: string | null;
  title: string;
  state: "live" | "finished";
  reported: boolean;
  status: { state: string; app?: string; kind?: string; msg?: string } | null;
  created_ms: number;
  status_ms: number | null;
  turn: number;
  parent: string | null;
  /** 目录/事实里的当前目录；已结束终端没有前台进程时靠它（SIGO-195 review C3）。 */
  cwd?: string;
  foreground: { cwd: string } | null;
}

function terminal(address: string, patch: Partial<FakeTerminal> = {}): FakeTerminal {
  return {
    address,
    name: null,
    title: "",
    state: "live",
    reported: false,
    status: null,
    created_ms: 1000,
    status_ms: null,
    turn: 0,
    parent: null,
    foreground: { cwd: "/work" },
    ...patch,
  };
}

class FakeCore {
  readonly terminals = new Map<string, FakeTerminal>();
  readonly subscribers = new Set<Socket>();
  readonly server: Server;
  readonly id: string;
  seq = 0;
  /** 可选的 `hc machine` 目标：地址加机器前缀，测试改名后订阅重建。 */
  machine: { id: string; name: string; state: string } | undefined;
  machineTerminals = new Map<string, FakeTerminal>();

  constructor(id: string) {
    this.id = id;
    this.server = createServer((socket) => {
      socket.on("error", () => {});
      createInterface({ input: socket }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        const reply = (result: unknown) =>
          socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
        if (method === "hello") reply({ core: { id: this.id, name: "host-local" }, generation: 1 });
        else if (method === "terminal.list")
          reply({
            terminals: [...this.terminals.values(), ...this.remoteTerminals()],
            machines: this.machines(),
          });
        else if (method === "terminal.get") {
          const local = this.localAddress(params.terminal);
          const found = this.terminals.get(local) ?? this.machineTerminals.get(local);
          if (found) reply(found);
          else
            socket.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32000, message: "not_found", data: { kind: "not_found" } },
              }) + "\n",
            );
        } else if (method === "events.subscribe") {
          reply({
            channel: null,
            seq: this.seq,
            terminals: [...this.terminals.values(), ...this.remoteTerminals()],
          });
          this.subscribers.add(socket);
          socket.once("close", () => this.subscribers.delete(socket));
        }
      });
    });
  }

  private localAddress(address: string): string {
    const slash = typeof address === "string" ? address.indexOf("/") : -1;
    return slash < 0 ? address : address.slice(slash + 1);
  }

  private remoteTerminals(): FakeTerminal[] {
    if (!this.machine || this.machine.state !== "connected") return [];
    return [...this.machineTerminals.values()].map((terminal) => {
      const remote = Object.assign({}, terminal);
      remote.address = `${this.machine!.name}/${terminal.address}`;
      return remote;
    });
  }

  private machines() {
    if (!this.machine) return [];
    return [
      {
        ...this.machine,
        since_ms: null,
        why: null,
        host: "fixture",
        version: "0.1.16",
        target: "fixture",
        session: null,
        temporary: false,
        via: false,
        keeps_running_after_logout: null,
        logout_linger_user: null,
      },
    ];
  }

  notify(method: string, params: object) {
    for (const socket of this.subscribers)
      socket.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  /** 改状态后只发 core 实际会发的 status 事件（不带 status_ms）。 */
  report(address: string, status: FakeTerminal["status"], at: number) {
    const current = this.terminals.get(address)!;
    current.reported = true;
    if (status?.state !== current.status?.state) current.status_ms = at;
    current.status = status;
    this.seq += 1;
    this.notify("event", {
      seq: this.seq,
      terminal: address,
      type: "status",
      data: { records: {}, reported: true, status },
    });
  }

  /** 落后的订阅者：发 missed 加新快照，替换此前的全部事实。 */
  missed() {
    this.seq += 1;
    this.notify("missed", {
      seq: this.seq,
      terminals: [...this.terminals.values(), ...this.remoteTerminals()],
    });
  }

  dropSubscribers() {
    for (const socket of this.subscribers) socket.destroy();
  }
}

let root: string | undefined;
let core: FakeCore | undefined;
let stop = new AbortController();

afterEach(async () => {
  stop.abort();
  core?.dropSubscribers();
  core?.server.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function start() {
  stop = new AbortController();
  root = mkdtempSync(join(tmpdir(), "sigo-projection-"));
  const socket = join(root, "core.sock");
  core = new FakeCore("fake-core");
  core.server.listen(socket);
  await once(core.server, "listening");
  const projection = new AgentProjection(new CoreSessions([socket]), "env-1");
  void projection.run(stop.signal);
  async function inbox(): Promise<TerminalInbox | undefined> {
    return projection.current()?.inbox;
  }
  return { core, projection, inbox, socket };
}

test("快照加增量：未上报终端只进降级列表，上报后按分组成条目并带补读的 status_ms", async () => {
  const { core, inbox } = await start();
  core.terminals.set("t1", terminal("t1", { name: "plain" }));
  core.terminals.set("t2", terminal("t2", { name: "agent" }));
  await expect.poll(inbox).toEqual({
    entries: [],
    fallback: [
      { reference: { environmentId: "env-1", coreId: "fake-core", address: "t1" }, title: "plain" },
      { reference: { environmentId: "env-1", coreId: "fake-core", address: "t2" }, title: "agent" },
    ],
  });
  await expect.poll(() => core.subscribers.size).toBe(1);
  core.report("t2", { state: "blocked", app: "codex", kind: "question", msg: "继续吗？" }, 5000);
  await expect
    .poll(async () => (await inbox())?.entries)
    .toEqual([
      {
        reference: { environmentId: "env-1", coreId: "fake-core", address: "t2" },
        group: "attention",
        state: "blocked",
        title: "agent",
        agent: "codex",
        kind: "question",
        message: "继续吗？",
        progress: null,
        since: 5000,
        turn: 0,
        parent: null,
        cwd: "/work",
        request: {
          reference: { environmentId: "env-1", coreId: "fake-core", address: "t2" },
          createdAt: 1000,
          turn: 0,
          blockedAt: 5000,
        },
        createdAt: 1000,
        mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
      },
    ]);
  expect((await inbox())?.fallback).toBeNull();
});

test("missed 与断线都换成新快照，不残留旧条目", async () => {
  const { core, inbox } = await start();
  core.terminals.set("t1", terminal("t1", { reported: true, status: { state: "working" } }));
  await expect.poll(async () => (await inbox())?.entries.map((e) => e.group)).toEqual(["active"]);

  // 订阅者落后：core 发 missed 加新快照，此前的 t1 已被移除、新出现 t3。
  core.terminals.delete("t1");
  core.terminals.set("t3", terminal("t3", { reported: true, status: { state: "done" } }));
  core.missed();
  await expect
    .poll(async () => (await inbox())?.entries.map((e) => [e.reference.address, e.group]))
    .toEqual([["t3", "done"]]);

  // 订阅被打断：断线期间 t3 结束、t4 上报 error；重连后只剩新快照里的事实。
  core.terminals.delete("t3");
  core.terminals.set("t4", terminal("t4", { reported: true, status: { state: "error" } }));
  core.dropSubscribers();
  await expect
    .poll(async () => (await inbox())?.entries.map((e) => [e.reference.address, e.group]))
    .toEqual([["t4", "attention"]]);
});

test("core 不可达时投影为空，不保留上一份快照", async () => {
  const { core, inbox } = await start();
  core.terminals.set("t1", terminal("t1", { reported: true, status: { state: "idle" } }));
  await expect.poll(async () => (await inbox())?.entries.length).toBe(1);
  core.server.close();
  core.dropSubscribers();
  await expect.poll(inbox).toBeUndefined();
});

test("Kept 终端等待替代 shell（没有前台）时终端仍算在：静音不丢，请求不可回答；终端结束才删", async () => {
  const { core, projection, inbox } = await start();
  core.terminals.set(
    "t1",
    terminal("t1", { reported: true, status: { state: "blocked" }, status_ms: 5000 }),
  );
  await expect.poll(async () => (await inbox())?.entries.length).toBe(1);
  const [entry] = (await inbox())!.entries;
  const marks = new InboxMarks(root!, "env-1");
  try {
    marks.mark("mute", entry!);
    // 原有前台进程退出，core 还没起替代 shell。
    core.terminals.set("t1", terminal("t1", { foreground: null }));
    core.missed();
    await expect.poll(async () => (await inbox())?.fallback).toEqual([]);
    const projected = projection.current()!;
    expect(projected.resolve(entry!.reference)).not.toEqual({ status: "terminal_unavailable" });
    expect(projected.resolve(entry!.request!)).toEqual({ status: "terminal_unavailable" });
    marks.settle(projection);
    expect(marks.decorate({ entries: [entry!], fallback: null }).entries[0]?.mark.muted).toBe(true);
    // 终端结束：静音随之删除。
    core.terminals.set("t1", terminal("t1", { state: "finished", foreground: null }));
    core.missed();
    await expect
      .poll(() => projection.current()?.resolve(entry!.reference))
      .toEqual({ status: "terminal_unavailable" });
    marks.settle(projection);
    expect(marks.decorate({ entries: [entry!], fallback: null }).entries[0]?.mark.muted).toBe(
      false,
    );
  } finally {
    marks.close();
  }
});

test("远端子 Agent 按父 core 的主机名归入本机 Agent 的树", async () => {
  const { core, inbox, projection } = await start();
  core.terminals.set("t1", terminal("t1", { reported: true, status: { state: "working" } }));
  core.machine = { id: "machine-1", name: "tx", state: "connected" };
  core.machineTerminals.set(
    "t2",
    terminal("t2", {
      parent: "host-local/t1",
      reported: true,
      status: { state: "blocked" },
    }),
  );
  projection.refresh();
  await expect
    .poll(async () => {
      const entries = (await inbox())?.entries ?? [];
      return arrangeInbox(entries).find(({ group }) => group === "attention")?.rows;
    })
    .toMatchObject([
      {
        entry: { reference: { coreId: "fake-core", address: "t1" } },
        helpers: [{ reference: { coreId: "machine-1", address: "t2" } }],
      },
    ]);
});

test("机器改名后按新机器名重建订阅，拿到改名后的终端事实", async () => {
  const started = await start();
  started.core.machine = { id: "machine-1", name: "tx", state: "connected" };
  started.core.machineTerminals.set("t1", terminal("t1", { foreground: { cwd: "/remote" } }));
  started.projection.refresh();
  await expect.poll(() => started.projection.cwds("machine-1").get("t1")).toBe("/remote");

  // `hc machine rename tx tx2`：旧 follower 的前缀匹配不到 `tx2/t2`，必须换新身份重订。
  started.core.machine = { id: "machine-1", name: "tx2", state: "connected" };
  started.core.machineTerminals.clear();
  started.core.machineTerminals.set("t2", terminal("t2", { foreground: { cwd: "/renamed" } }));
  started.projection.refresh();
  await expect.poll(() => started.projection.cwds("machine-1").get("t2")).toBe("/renamed");
  expect(started.projection.cwds("machine-1").get("t1")).toBeUndefined();
});

test("同一机器从 core A 换到 core B 提供时按 sourceCoreId 重建订阅（SIGO-195 review C1）", async () => {
  stop = new AbortController();
  // 同一远端机器（coreId/名字/状态都不变），只是由另一台本机 core 提供。
  let source = "core-a";
  let followed = 0;
  function session() {
    const owner = source;
    return {
      coreId: "machine-1",
      name: "tx",
      machine: {
        id: "machine-1",
        name: "tx",
        state: "connected",
        sourceCoreId: owner,
      },
      async follow() {
        followed += 1;
        const terminal = owner === "core-a" ? "ta" : "tb";
        return {
          coreId: "machine-1",
          messages: (async function* () {
            yield {
              kind: "snapshot",
              seq: 1,
              terminals: [
                {
                  address: terminal,
                  name: null,
                  title: "",
                  state: "live",
                  foreground: { cwd: `/${owner}` },
                },
              ],
            };
            await new Promise<void>((resolve) =>
              stop.signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          })(),
          terminal: async () => undefined,
        };
      },
    };
  }
  const sessions = {
    async list() {
      return [session()];
    },
  } as unknown as CoreSessions;
  const projection = new AgentProjection(sessions, "env-1");
  void projection.run(stop.signal);
  await expect.poll(() => projection.cwds("machine-1").get("ta")).toBe("/core-a");
  source = "core-b";
  projection.refresh();
  await expect.poll(() => projection.cwds("machine-1").get("tb")).toBe("/core-b");
  expect(followed).toBe(2);
  expect(projection.cwds("machine-1").get("ta")).toBeUndefined();
});

test("已结束终端退回目录里的 cwd，Space 落点不永久 pending（SIGO-195 review C3）", async () => {
  const { core, projection } = await start();
  core.terminals.set("t1", terminal("t1", { state: "finished", foreground: null, cwd: "/gone" }));
  // 事件快照带着目录里的 cwd：finished 没有前台进程，仍能算出落点。
  await expect.poll(() => projection.cwds("fake-core").get("t1")).toBe("/gone");
});

test("解析 socket 期间 refresh：解析完立即再扫一轮，不等 5 秒", async () => {
  stop = new AbortController();
  const calls: (() => void)[] = [];
  const sessions = new CoreSessions(
    () =>
      new Promise<readonly string[]>((resolve) => {
        calls.push(() => resolve([]));
      }),
  );
  const projection = new AgentProjection(sessions, "env-1");
  void projection.run(stop.signal);
  await expect.poll(() => calls.length).toBe(1);
  // 第一轮解析还没返回时换了 core。
  projection.refresh();
  calls[0]!();
  await expect.poll(() => calls.length, { timeout: 1000 }).toBe(2);
  calls[1]!();
});

class FakeFramedCore {
  readonly terminals = new Map<string, FakeTerminal>();
  readonly machineTerminals = new Map<string, FakeTerminal>();
  readonly server: Server;
  readonly id: string;
  readonly sockets = new Set<Socket>();
  activeSocket: Socket | undefined;
  activeEventChannel: number | undefined;
  seq = 1;
  framedConnections = 0;
  subscribeCalls = 0;
  listCalls = 0;
  getCalls = 0;
  holdNextGet = false;
  heldGets: (() => void)[] = [];
  notifyGetHeld: (() => void) | undefined;
  machine: { id: string; name: string; state: string } | undefined;

  constructor(id: string) {
    this.id = id;
    let nextChannel = 1;
    this.server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.once("close", () => {
        this.sockets.delete(socket);
        if (this.activeSocket === socket) {
          this.activeSocket = undefined;
          this.activeEventChannel = undefined;
        }
      });
      let framed = false;
      let buf: Buffer = Buffer.alloc(0);

      const sendReply = (replyId: number, result: unknown) => {
        if (socket.destroyed) return;
        const json = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: replyId, result }));
        if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
        else socket.write(Buffer.concat([json, Buffer.from("\n")]));
      };

      const sendFail = (replyId: number, kind: string) => {
        if (socket.destroyed) return;
        const json = Buffer.from(
          JSON.stringify({ jsonrpc: "2.0", id: replyId, error: { code: -32000, data: { kind } } }),
        );
        if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
        else socket.write(Buffer.concat([json, Buffer.from("\n")]));
      };

      socket.on("data", (chunk: Buffer) => {
        buf = buf.length > 0 ? Buffer.concat([buf, chunk]) : chunk;
        while (buf.length > 0) {
          let payload: Buffer;
          if (framed) {
            if (buf.length < 9) return;
            const ch = buf.readUInt32LE(0);
            const kind = buf.readUInt8(4);
            const len = buf.readUInt32LE(5);
            if (buf.length < 9 + len) return;
            payload = buf.subarray(9, 9 + len);
            buf = buf.subarray(9 + len);
            if (kind === FRAME_KIND.CLOSE) {
              if (this.activeEventChannel === ch) this.activeEventChannel = undefined;
              continue;
            }
            if (ch !== 0 || kind !== FRAME_KIND.DATA) continue;
          } else {
            const nl = buf.indexOf(10);
            if (nl < 0) return;
            payload = buf.subarray(0, nl);
            buf = buf.subarray(nl + 1);
          }

          const req = JSON.parse(payload.toString()) as {
            id: number;
            method: string;
            params?: Record<string, unknown>;
          };

          if (req.method === "hello") {
            const wantFramed = req.params?.["framed"] === true;
            sendReply(req.id, {
              core: { id: this.id, name: "host-local" },
              generation: 1,
              framed: wantFramed,
            });
            framed = wantFramed;
            if (framed) {
              this.framedConnections += 1;
              this.activeSocket = socket;
            }
            continue;
          }

          if (req.method === "events.subscribe") {
            this.subscribeCalls += 1;
            const ch = framed ? nextChannel++ : null;
            if (ch !== null) this.activeEventChannel = ch;
            sendReply(req.id, {
              channel: ch,
              seq: this.seq,
              terminals: this.allTerminals(),
            });
            continue;
          }

          if (req.method === "terminal.list") {
            this.listCalls += 1;
            sendReply(req.id, {
              terminals: this.allTerminals(),
              machines: this.machinesList(),
            });
            continue;
          }

          if (req.method === "terminal.get") {
            this.getCalls += 1;
            const rawAddress = String(req.params?.["terminal"] ?? "");
            const slash = rawAddress.indexOf("/");
            const local = slash < 0 ? rawAddress : rawAddress.slice(slash + 1);
            const found =
              slash < 0
                ? this.terminals.get(local)
                : this.machine && this.machine.name === rawAddress.slice(0, slash)
                  ? this.machineTerminals.get(local)
                  : undefined;
            const respond = () => {
              if (!found) sendFail(req.id, "not_found");
              else
                sendReply(req.id, {
                  ...found,
                  address: rawAddress,
                });
            };
            if (this.holdNextGet) {
              this.holdNextGet = false;
              this.heldGets.push(respond);
              this.notifyGetHeld?.();
              this.notifyGetHeld = undefined;
              continue;
            }
            respond();
            continue;
          }

          sendReply(req.id, {});
        }
      });
    });
  }

  private allTerminals(): FakeTerminal[] {
    const remote =
      this.machine && this.machine.state === "connected"
        ? [...this.machineTerminals.values()].map((item) => {
            const copy = Object.assign({}, item);
            copy.address = `${this.machine!.name}/${item.address}`;
            return copy;
          })
        : [];
    return [...this.terminals.values(), ...remote];
  }

  private machinesList() {
    if (!this.machine) return [];
    return [
      {
        ...this.machine,
        since_ms: null,
        why: null,
        host: "fixture",
        version: "0.1.22",
        target: "fixture",
        session: null,
        temporary: false,
        via: false,
        keeps_running_after_logout: null,
        logout_linger_user: null,
      },
    ];
  }

  pushEvent(type: string, address: string, data: unknown) {
    if (!this.activeSocket || this.activeEventChannel === undefined) {
      throw new Error("No active event channel");
    }
    this.seq += 1;
    this.activeSocket.write(
      encodeFrame(
        this.activeEventChannel,
        FRAME_KIND.DATA,
        Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "event",
            params: { seq: this.seq, type, terminal: address, data },
          }),
        ),
      ),
    );
  }

  report(address: string, status: FakeTerminal["status"], at: number, turn = 1) {
    const current = this.terminals.get(address)!;
    current.reported = true;
    current.status_ms = at;
    current.turn = turn;
    current.status = status;
    this.pushEvent("status", address, { records: {}, reported: true, status });
  }

  pushMissed() {
    if (!this.activeSocket || this.activeEventChannel === undefined) {
      throw new Error("No active event channel");
    }
    this.seq += 10;
    this.activeSocket.write(
      encodeFrame(
        this.activeEventChannel,
        FRAME_KIND.DATA,
        Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "missed",
            params: { seq: this.seq, terminals: this.allTerminals() },
          }),
        ),
      ),
    );
  }

  dropAll() {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
  }

  waitGetHeld(): Promise<void> {
    if (this.heldGets.length > 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.notifyGetHeld = resolve;
    });
  }

  releaseHeldGets() {
    for (const fn of this.heldGets.splice(0)) fn();
  }
}

test("共享事件源模式：单连接单订阅、无重复 subscribeCore、明确区分 snapshot/event/missed 且补读防复活", async () => {
  stop = new AbortController();
  root = mkdtempSync(join(tmpdir(), "sigo-projection-shared-"));
  const socket = join(root, "core.sock");
  const framedCore = new FakeFramedCore("shared-core");
  framedCore.terminals.set("t1", terminal("t1", { name: "local-agent" }));
  framedCore.machine = { id: "machine-1", name: "tx", state: "connected" };
  framedCore.machineTerminals.set(
    "t2",
    terminal("t2", {
      name: "remote-agent",
      parent: "host-local/t1",
      reported: true,
      status: { state: "blocked", app: "codex", msg: "远端旧问题" },
      status_ms: 4000,
      turn: 1,
    }),
  );
  framedCore.server.listen(socket);
  await once(framedCore.server, "listening");

  const sessions = new CoreSessions([socket], {
    persistent: true,
    environmentId: "env-shared",
    reconnectBaseDelayMs: 40,
    reconnectMaxDelayMs: 80,
  });
  const projection = new AgentProjection(sessions, "env-shared");
  const history: { origin: InboxProjectionOrigin | undefined; addresses: string[] }[] = [];
  projection.subscribe(() => {
    const current = projection.current();
    history.push({
      origin: current?.origin,
      addresses:
        current?.inbox.entries.map((e) => `${e.reference.coreId}:${e.reference.address}`) ?? [],
    });
  });

  try {
    void projection.run(stop.signal);
    await expect
      .poll(() =>
        projection
          .current()
          ?.inbox.entries.map((e) => `${e.reference.coreId}:${e.reference.address}`),
      )
      .toEqual(["machine-1:t2"]);

    // 1. 即使存在本机 core 和机器目标，只建立 1 条共享 framed 连接和 1 条逻辑 events.subscribe 订阅。
    expect(framedCore.framedConnections).toBe(1);
    expect(framedCore.subscribeCalls).toBe(1);
    expect(projection.current()?.origin).toBe("snapshot");

    // 2. 新增量 status 事件：按需经共享会话补读 status_ms 并发布 origin === "event"，不新建连接。
    framedCore.report("t1", { state: "blocked", app: "codex", msg: "本地新问题" }, 6000, 1);
    await expect
      .poll(
        () => projection.current()?.inbox.entries.find((e) => e.reference.address === "t1")?.since,
      )
      .toBe(6000);
    expect(projection.current()?.origin).toBe("event");
    expect(framedCore.framedConnections).toBe(1);
    expect(framedCore.subscribeCalls).toBe(1);

    // 3. 并发补读防复活：t1 触发 terminal.get 在途期间被 removed，迟到回包不得复活 t1。
    framedCore.holdNextGet = true;
    framedCore.report("t1", { state: "done", app: "codex" }, 7000, 1);
    await framedCore.waitGetHeld();
    framedCore.terminals.delete("t1");
    framedCore.pushEvent("removed", "t1", null);
    await expect
      .poll(() => projection.current()?.inbox.entries.some((e) => e.reference.address === "t1"))
      .toBe(false);
    framedCore.releaseHeldGets();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(projection.current()?.inbox.entries.some((e) => e.reference.address === "t1")).toBe(
      false,
    );

    // 4. missed 快照：刷新为新快照并标记 origin === "missed"。
    framedCore.terminals.set(
      "t3",
      terminal("t3", {
        name: "missed-agent",
        reported: true,
        status: { state: "blocked", app: "codex", msg: "missed期间出现" },
        status_ms: 8000,
        turn: 1,
      }),
    );
    framedCore.pushMissed();
    await expect
      .poll(() => projection.current()?.inbox.entries.some((e) => e.reference.address === "t3"))
      .toBe(true);
    expect(
      history.some((item) => item.origin === "missed" && item.addresses.includes("shared-core:t3")),
    ).toBe(true);

    // 5. 底层连接断开并重连：自动恢复最新状态且标记 origin === "snapshot"，无需另开 subscribeCore。
    framedCore.terminals.delete("t3");
    framedCore.terminals.set(
      "t4",
      terminal("t4", {
        name: "reconnected-agent",
        reported: true,
        status: { state: "error", app: "codex", msg: "断线期间出错" },
        status_ms: 9000,
        turn: 1,
      }),
    );
    framedCore.dropAll();
    await expect
      .poll(() => projection.current()?.inbox.entries.map((e) => e.reference.address))
      .toEqual(expect.arrayContaining(["t4", "t2"]));
    expect(projection.current()?.inbox.entries.some((e) => e.reference.address === "t3")).toBe(
      false,
    );
    expect(projection.current()?.origin).toBe("snapshot");
    expect(framedCore.subscribeCalls).toBe(2);
  } finally {
    sessions.close();
    framedCore.dropAll();
    framedCore.server.close();
  }
});
