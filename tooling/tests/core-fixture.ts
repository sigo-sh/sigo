// 终端验收共用的 core：设了 SIGO_TEST_HC 时启动隔离的真实 core（临时 HOME/XDG、显式 HC_SOCKET）跑探针，
// 否则用协议夹具模拟同一个 t7 终端。captureScreen 读 xterm 画到 canvas 上的文字。
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";

const probe = fileURLToPath(new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url));
const hc = process.env.SIGO_TEST_HC;
const flood = fileURLToPath(new URL("./flood.py", import.meta.url));
const directViewer = fileURLToPath(new URL("./direct-viewer.py", import.meta.url));

function fixtureFrame(channel: number, kind: number, data: Buffer) {
  const header = Buffer.alloc(9);
  header.writeUInt32LE(channel);
  header[4] = kind;
  header.writeUInt32LE(data.length, 5);
  return Buffer.concat([header, data]);
}

type ProbeMode = "fullscreen" | "link";
// 与 probe.py 的 MODES 一致：夹具模式按同样的字节画面。
const PROBE_MODES: Record<ProbeMode, readonly [string, string]> = {
  fullscreen: ["\x1b[?1049h\x1b[?1000h\x1b[?1006h", ""],
  link: ["", "\r\n\x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\"],
};

/** 探针读数：真实 core 下来自 probe.py（`pid` 是探针进程）；夹具下 `pid` 为 undefined。`keys` 是收到字节的 hex。 */
export interface ProbeReading {
  pid: number | undefined;
  grid: [number, number];
  keys: string;
}

/** 夹具 t7 上报的 Agent 状态（OSC 7501 的线上事实），让 Inbox 出现一条可标记的条目；真实 core 不支持。 */
export interface FixtureAgent {
  state: string;
  createdMs: number;
  statusMs: number;
  turn: number;
}

/**
 * `socketPath` 默认是 `<root>/core.sock`；要让桌面本机扫描发现时放到 `<XDG_RUNTIME_DIR>/herdr-core/` 下。
 * `mode` 是探针画面：`fullscreen` 像 vim 一样进 alt screen 并开 SGR 鼠标上报；`link` 在第二行画 OSC 8 链接。
 * `agent` 只对夹具生效：t7 在 Agent 投影里上报该状态。
 */
export async function startCore(
  root: string,
  name: string,
  socketPath = join(root, "core.sock"),
  {
    mode,
    agent,
    extraTerminals = [],
    floods = [],
  }: {
    mode?: ProbeMode;
    agent?: FixtureAgent;
    extraTerminals?: readonly string[];
    /** 只对真实 core 生效：按名字起刷屏终端（flood.py），`history` 行长历史后每秒 `rate` 字节。 */
    floods?: readonly { name: string; history: number; rate: number }[];
  } = {},
) {
  const [prefix, suffix] = mode ? PROBE_MODES[mode] : ["", ""];
  mkdirSync(root, { mode: 0o700 });
  const monitor = join(root, "probe.sock");
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    HC_SESSION: basename(root),
    HC_SOCKET: socketPath,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const run = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, {
      env,
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    });

  if (hc) {
    run("server", "start");
    try {
      for (let index = 1; index < 7; index++) {
        run("run", "--bg", "--no-parent", "--no-notify", "/usr/bin/true");
      }
      const { address } = JSON.parse(
        run(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          name,
          "python3",
          probe,
          monitor,
          ...(mode ? [mode] : []),
        ),
      );
      expect(address).toBe("t7");
      const extraAddresses = extraTerminals.map((label, index) => {
        const { address } = JSON.parse(
          run(
            "run",
            "--bg",
            "--no-parent",
            "--no-notify",
            "--name",
            label,
            "python3",
            probe,
            join(root, `p${index}.sock`),
          ),
        ) as { address: string };
        return address;
      });
      const floodAddresses = floods.map(({ name: label, history, rate }) => {
        const { address } = JSON.parse(
          run(
            "run",
            "--bg",
            "--no-parent",
            "--no-notify",
            "--name",
            label,
            "python3",
            flood,
            String(history),
            String(rate),
            join(root, `${label}.bytes`),
          ),
        ) as { address: string };
        return address;
      });
      return {
        socketPath,
        extraAddresses,
        floodAddresses,
        /** 刷屏终端 `name` 到此刻实际写进 PTY 的累计字节数（flood.py 每 0.5 秒记一次）。 */
        floodBytes: (label: string) => {
          try {
            return Number(readFileSync(join(root, `${label}.bytes`), "utf8"));
          } catch {
            return 0;
          }
        },
        /** 读第 index 个额外终端的探针（`extraTerminals` 顺序）。 */
        probeExtra: (index: number): Promise<ProbeReading> =>
          readProbe(join(root, `p${index}.sock`)),
        monitor,
        writeOutput: undefined,
        runs: undefined,
        update: (value: string) => run("keys", "t7", value),
        /** 读 t7 探针：pid、PTY 尺寸与收到的按键。 */
        probe: (): Promise<ProbeReading> => readProbe(monitor),
        /** `hc get --json`：终端在 core 里的状态、labels 等。 */
        get: (address: string) =>
          JSON.parse(run("get", address, "--json")) as {
            state: string;
            labels?: Record<string, string>;
          },
        direct: (cols: number, rows: number) =>
          spawn("python3", [directViewer, hc, "t7", String(cols), String(rows)], {
            env,
            cwd: root,
            stdio: ["pipe", "pipe", "inherit"],
          }),
        stop: async () => {
          run("server", "stop");
        },
      };
    } catch (error) {
      run("server", "stop");
      throw error;
    }
  }

  let keys = "";
  let document = { version: 0, value: null as unknown };
  // 新建终端（terminal.run）开出的终端：地址从 t8 起，画面和 t7 共用同一份夹具输出。
  type FixtureTerminal = {
    address: string;
    name: string | null;
    state: "live" | "finished";
    argv?: string[];
    cwd?: string | null;
    labels?: Record<string, string>;
  };
  const extra = extraTerminals.map((name, index): FixtureTerminal => ({
    address: `t${index + 8}`,
    name,
    state: "live",
  }));
  const terminals: FixtureTerminal[] = [{ address: "t7", name, state: "live" }, ...extra];
  const runs: FixtureTerminal[] = [];
  // 地址单调递增：rm 之后不复用旧地址，免得新终端顶替刚回收的那个，掩盖回收断言。
  let nextAddress = 8 + extra.length;
  let size = { cols: 80, rows: 24 };
  // 每条连接上收画面的那个通道：observe 通道；只开了接管通道的连接（Companion 的 active 流）收在接管通道上。
  // 终端 Host 在同一条连接上先开 observe 通道、接管时再开 active 通道（SIGO-180），通道号按连接递增。
  const viewers = new Map<Socket, number>();
  function resizeViewers(grid: typeof size) {
    size = grid;
    const payload = Buffer.alloc(4);
    payload.writeUInt16LE(grid.cols);
    payload.writeUInt16LE(grid.rows, 2);
    for (const [viewer, channel] of viewers) {
      viewer.write(fixtureFrame(channel, 3, payload));
      paint(viewer);
    }
  }
  const sockets = new Set<Socket>();
  function paint(socket: Socket) {
    socket.write(
      fixtureFrame(
        viewers.get(socket) ?? 1,
        0,
        Buffer.from(
          prefix + "\x1b[2J\x1b[HKEYS[" + Buffer.from(keys).toString("hex") + "]" + suffix,
        ),
      ),
    );
  }
  const fixture = createServer((socket) => {
    sockets.add(socket);
    // 客户端（例如中继隧道被关掉后的 Companion）可能在回复前断开；写入失败不是夹具的错误。
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      sockets.delete(socket);
      viewers.delete(socket);
    });
    let framed = false;
    let nextChannel = 1;
    const observeChannels = new Set<number>();
    const activeChannels = new Set<number>();
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length) {
        const newline = framed ? -1 : pending.indexOf(10);
        if (framed && pending.length < 9) return;
        const length = framed ? pending.readUInt32LE(5) : newline;
        if (length < 0 || pending.length < length + (framed ? 9 : 1)) return;
        const payload = pending.subarray(framed ? 9 : 0, framed ? 9 + length : length);
        const channel = framed ? pending.readUInt32LE() : 0;
        const kind = framed ? pending[4] : 0;
        pending = pending.subarray(length + (framed ? 9 : 1));
        if (channel !== 0) {
          if (activeChannels.has(channel) && kind === 0) {
            keys += payload.toString();
            for (const viewer of viewers.keys()) paint(viewer);
          } else if (activeChannels.has(channel) && kind === 3) {
            resizeViewers({
              cols: payload.readUInt16LE(),
              rows: payload.readUInt16LE(2),
            });
          } else if (kind === 2) {
            // 客户端关通道（放开接管、退订）。
            activeChannels.delete(channel);
            observeChannels.delete(channel);
          } else if (activeChannels.has(channel)) {
            // 接管通道上的 credit、焦点、显示信息（FACTS，SIGO-193 格子像素）与自动应答：夹具不处理。
            expect([1, 4, 5, 6]).toContain(kind);
          } else {
            expect(kind).toBe(1);
          }
          continue;
        }
        const { id, method, params } = JSON.parse(payload.toString());
        const reply = (result: object) => {
          const json = JSON.stringify({ jsonrpc: "2.0", id, result });
          socket.write(framed ? fixtureFrame(0, 0, Buffer.from(json)) : json + "\n");
        };
        if (method === "hello") {
          reply({
            core: { id: name },
            generation: 1,
            framed: params.framed === true,
          });
          framed = params.framed === true;
        } else if (method === "terminal.list") {
          reply({
            terminals: terminals
              .filter(({ state }) => params.all === true || state === "live")
              .map(({ address, name, state }) => ({ address, name, state })),
          });
        } else if (method === "terminal.run") {
          const terminal: FixtureTerminal = {
            address: `t${nextAddress++}`,
            name: params.name ?? null,
            state: "live",
            argv: params.argv,
            cwd: params.cwd,
            labels: params.labels,
          };
          terminals.push(terminal);
          runs.push(terminal);
          reply({ address: terminal.address });
        } else if (method === "terminal.kill" || method === "terminal.rm") {
          const index = terminals.findIndex(({ address }) => address === params.terminal);
          const terminal = terminals[index];
          if (!terminal) {
            socket.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32000, data: { kind: "not_found" } },
              }) + "\n",
            );
            continue;
          }
          if (method === "terminal.kill") terminal.state = "finished";
          else terminals.splice(index, 1);
          reply(method === "terminal.kill" ? terminal : { removed: terminal.address });
        } else if (method === "events.subscribe") {
          // Companion 的 Agent 投影订阅：给快照后保持连接，不再发事件。没给 `agent` 时夹具终端不上报状态，
          // 带前台进程的 live 终端进 Inbox 降级列表（侧栏里打开终端的入口）；给了就作为一条 Agent 条目进 Inbox。
          reply({
            channel: null,
            seq: 0,
            terminals: [
              {
                address: "t7",
                name,
                state: "live",
                foreground: { cwd: "/" },
                ...(agent && {
                  reported: true,
                  status: { state: agent.state, app: "fixture", title: name },
                  created_ms: agent.createdMs,
                  status_ms: agent.statusMs,
                  turn: agent.turn,
                }),
              },
            ],
          });
        } else if (method === "terminal.get") {
          // 单个终端的事实（重新运行沿用已结束终端的 argv、cwd、名字和 labels）。
          const terminal = terminals.find(({ address }) => address === params.terminal);
          if (!terminal) {
            socket.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32000, data: { kind: "not_found" } },
              }) + "\n",
            );
            continue;
          }
          reply({
            address: terminal.address,
            name: terminal.name,
            state: terminal.state,
            argv: terminal.argv ?? ["/bin/sh"],
            cwd: terminal.cwd ?? null,
            labels: terminal.labels ?? {},
            keep: false,
          });
        } else if (method === "doc.get") {
          expect(params.name).toBe("herdr-app");
          reply(document);
        } else if (method === "doc.set") {
          expect(params.name).toBe("herdr-app");
          if (params.version !== document.version) {
            socket.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id,
                error: { code: -32000, data: { kind: "conflict" } },
              }) + "\n",
            );
          } else {
            document = { version: document.version + 1, value: params.value };
            reply({ version: document.version });
          }
        } else {
          expect(method).toBe("terminal.attach");
          // 只有 observe 通道协商尺寸通知；终端 Host 的接管通道（SIGO-180）不带这个字段，等同 false。
          expect(params.resize_notifications ?? false).toBe(params.observe);
          expect(terminals.map(({ address }) => address)).toContain(params.terminal);
          const channel = nextChannel++;
          reply({
            channel,
            resize_notifications: params.observe,
            terminal: { address: params.terminal },
          });
          const grid = Buffer.alloc(4);
          if (params.observe) observeChannels.add(channel);
          else activeChannels.add(channel);
          // 收画面的通道：有 observe 通道就用它，否则用这条接管通道（Companion 的 active 流）。
          if (params.observe || !viewers.has(socket)) viewers.set(socket, channel);
          if (!params.observe) resizeViewers({ cols: params.cols, rows: params.rows });
          grid.writeUInt16LE(size.cols);
          grid.writeUInt16LE(size.rows, 2);
          if (params.observe) socket.write(fixtureFrame(channel, 3, grid));
          paint(socket);
        }
      }
    });
  });
  fixture.listen(socketPath);
  await once(fixture, "listening");
  return {
    socketPath,
    extraAddresses: extra.map(({ address }) => address),
    floodAddresses: [] as string[],
    floodBytes: (_label: string) => 0,
    probeExtra: undefined,
    monitor: undefined,
    direct: undefined,
    get: undefined,
    /** 夹具收到的 terminal.run（新建终端）；真实 core 用 `hc ls` 核对。 */
    runs,
    writeOutput(value: string) {
      for (const [viewer, channel] of viewers)
        viewer.write(fixtureFrame(channel, 0, Buffer.from(value)));
    },
    update(value: string) {
      keys += value;
      for (const viewer of viewers.keys()) paint(viewer);
    },
    /** 夹具记下的 PTY 尺寸与按键，形状同真实探针（没有探针进程，`pid` 为 undefined）。 */
    probe: async (): Promise<ProbeReading> => ({
      pid: undefined,
      grid: [size.cols, size.rows],
      keys: Buffer.from(keys).toString("hex"),
    }),
    async stop() {
      for (const socket of sockets) socket.destroy();
      const closed = once(fixture, "close");
      fixture.close();
      await closed;
    },
  };
}

/**
 * 收尾按顺序逐步执行（等价于层层嵌套的 try/finally）：前一步抛错，后面的步骤照样执行，免得 core 或目录泄漏；
 * 全部跑完后抛出第一个错误。
 */
export async function cleanUp(...steps: (() => unknown)[]) {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw errors[0];
}

export async function readProbe(path: string) {
  const socket = createConnection(path).setEncoding("utf8");
  let json = "";
  for await (const chunk of socket) json += chunk;
  return JSON.parse(json) as {
    pid: number;
    grid: [number, number];
    keys: string;
  };
}

/** 对 core 发一次 JSON-RPC（例如 `terminal.kill`），返回原始回复（含 `result` 或 `error`）。 */
export async function coreRpc(socketPath: string, method: string, params: object = {}) {
  const socket = createConnection(socketPath).setEncoding("utf8");
  try {
    socket.write(
      [
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hello", params: { generation: 1 } }),
        JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
        "",
      ].join("\n"),
    );
    let pending = "";
    for await (const chunk of socket) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const reply = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
        if (reply.id === 2) return reply;
      }
    }
    throw new Error("Core did not reply.");
  } finally {
    socket.destroy();
  }
}

export async function captureScreen(page: Page) {
  await page.addInitScript(() => {
    // 按坐标记下画到 canvas 上的每个字；渲染器清行（整行 fillRect 背景）、清屏（整画布 fillRect）
    // 或 clearRect 时把落在矩形里的字一并删掉，否则旧格子会一直留着，「保留最后一帧」之类的断言会假绿。
    // 字格另按 y 分行建索引：渲染器整屏重画时每格一次 fillRect，逐格扫全部字格是平方级，
    // 200×120 的画面重画一次就要卡住页面几秒。
    type Cell = [number, number, string];
    type Painted = { cells: Map<string, Cell>; rows: Map<number, Set<string>> };
    const paints = new WeakMap<HTMLCanvasElement, Painted>();
    const queued = new WeakSet<HTMLCanvasElement>();
    const publish = (canvas: HTMLCanvasElement, { cells }: Painted) => {
      if (queued.has(canvas)) return;
      queued.add(canvas);
      queueMicrotask(() => {
        queued.delete(canvas);
        canvas.dataset.painted = JSON.stringify(
          [...cells.entries()].map(([key, [, , text]]) => [key, text]),
        );
      });
    };
    const paintedOf = (canvas: HTMLCanvasElement) => {
      let painted = paints.get(canvas);
      if (!painted) {
        painted = { cells: new Map(), rows: new Map() };
        paints.set(canvas, painted);
      }
      return painted;
    };
    const erase = (canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number) => {
      const painted = paints.get(canvas);
      if (!painted?.cells.size) return;
      const [left, right] = w < 0 ? [x + w, x] : [x, x + w];
      const [top, bottom] = h < 0 ? [y + h, y] : [y, y + h];
      let erased = false;
      for (const [cy, keys] of painted.rows) {
        if (cy < top || cy > bottom) continue;
        for (const key of keys) {
          const cell = painted.cells.get(key);
          if (cell && cell[0] >= left && cell[0] < right) {
            painted.cells.delete(key);
            keys.delete(key);
            erased = true;
          }
        }
        if (!keys.size) painted.rows.delete(cy);
      }
      if (erased) publish(canvas, painted);
    };
    const prototype = CanvasRenderingContext2D.prototype;
    const { fillText, fillRect, clearRect } = prototype;
    prototype.fillText = function (text, x, y, maxWidth) {
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
      const painted = paintedOf(this.canvas);
      const key = `${y},${x}`;
      painted.cells.set(key, [x, y, text]);
      let row = painted.rows.get(y);
      if (!row) {
        row = new Set();
        painted.rows.set(y, row);
      }
      row.add(key);
      publish(this.canvas, painted);
    };
    prototype.fillRect = function (x, y, w, h) {
      fillRect.call(this, x, y, w, h);
      erase(this.canvas, x, y, w, h);
    };
    prototype.clearRect = function (x, y, w, h) {
      clearRect.call(this, x, y, w, h);
      erase(this.canvas, x, y, w, h);
    };
  });
  return (canvas = page.locator("canvas")) =>
    canvas
      .evaluate(
        async (canvas) => {
          // Rust 渲染器（SIGO-187 起桌面默认）在 Worker 里画，拦不到 fillText：改读它画上的视口文字（常驻开发埋点）。
          const host: unknown = Reflect.get(window, "sigoTerminalHost");
          const screenText =
            host && typeof host === "object" ? Reflect.get(host, "screenText") : undefined;
          if (canvas.dataset.painted === undefined && typeof screenText === "function") {
            const text: unknown = await screenText(canvas);
            if (typeof text === "string") return text;
          }
          const cells: [string, string][] = JSON.parse(canvas.dataset.painted ?? "[]");
          return cells
            .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
            .map(([, text]) => text)
            .join("");
        },
        undefined,
        { timeout: 1000 },
      )
      .catch(() => "");
}

/** 直接读写 core 里的共享布局文档（herdr-app），用来预置或核对布局。 */
export async function layoutRpc(
  socketPath: string,
  method: "doc.get" | "doc.set",
  params: object = {},
) {
  const socket = createConnection(socketPath).setEncoding("utf8");
  try {
    socket.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "hello",
          params: { generation: 1 },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method,
          params: { name: "herdr-app", ...params },
        }),
        "",
      ].join("\n"),
    );
    let pending = "";
    for await (const chunk of socket) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const reply = JSON.parse(line);
        if (reply.id === 2) return reply;
      }
    }
    throw new Error("Core did not reply.");
  } finally {
    socket.destroy();
  }
}
