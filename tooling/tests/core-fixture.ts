// 终端验收共用的 core：设了 SIGO_TEST_HC 时启动隔离的真实 core（临时 HOME/XDG、显式 HC_SOCKET）跑探针，
// 否则用协议夹具模拟同一个 t7 终端。captureScreen 读 xterm 画到 canvas 上的文字。
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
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

type ProbeMode =
  | "fullscreen"
  | "link"
  | "blocked"
  | "keyboard-events"
  | "bracketed-paste"
  | "grid"
  | "history-keys"
  | "search-history";
// 与 probe.py 的 MODES 一致：夹具模式按同样的字节画面。
const PROBE_MODES: Record<ProbeMode, readonly [string, string]> = {
  grid: ["", ""],
  blocked: ["", ""],
  fullscreen: ["\x1b[?1049h\x1b[?1000h\x1b[?1006h", ""],
  link: ["", "\r\n\x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\"],
  "keyboard-events": ["\x1b[>11u", ""],
  "bracketed-paste": ["\x1b[?2004h", ""],
  "history-keys": ["", ""],
  "search-history": ["", ""],
};

/** 探针读数：真实 core 下来自 probe.py（`pid` 是探针进程）；夹具下 `pid` 为 undefined。`keys` 是收到字节的 hex。 */
export interface ProbeReading {
  pid: number | undefined;
  grid: [number, number];
  keys: string;
  tick?: number;
  resizeRedraws?: number;
  /** 探针收到的 SIGWINCH 次数（真实 core）。 */
  winches?: number;
  /** 最近 16 次 SIGWINCH 时的 PTY 行列（`列x行`）。 */
  winchGrids?: string[];
}

/** 夹具 t7 上报的 Agent 状态（OSC 7501 的线上事实），让 Inbox 出现一条可标记的条目；真实 core 不支持。 */
export interface FixtureAgent {
  state: string;
  createdMs: number;
  statusMs: number;
  turn: number;
}

/** 夹具里的一个 `hc machine` 目标：永久 id、本机 core 对它的称呼、连接状态和默认终端。 */
export interface FixtureMachineOption {
  name: string;
  id?: string;
  state?: string;
  since?: number | null;
  why?: string | null;
  terminals?: readonly {
    address: string;
    name?: string;
    cwd?: string;
    title?: string;
    cols?: number;
    rows?: number;
  }[];
  /** 目标机上已有的共享布局文档。 */
  document?: { version: number; value: unknown };
  /** `machine.exec` 的结果；远端仓库投影的用例可以把路径映射到本机临时目录。 */
  exec?: (request: { argv: readonly string[]; cwd?: string | null; on?: string }) =>
    | { code: number; stdout?: string; stderr?: string }
    | Promise<{
        code: number;
        stdout?: string;
        stderr?: string;
      }>;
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
    keepRecoveryProbe = false,
    sceneMarkers = false,
    floods = [],
    delayActiveAttach,
    failRuns = 0,
    machines = [],
  }: {
    mode?: ProbeMode;
    /** 给每个真实 PTY 的第二行画独立色标，供整窗像素验收。 */
    sceneMarkers?: boolean | "continuous" | "one-shot" | "resize-redraw";
    agent?: FixtureAgent;
    /** 额外终端；可给启动目录（真实 core 用 --cwd，夹具写进 terminal.get 的 cwd）。 */
    extraTerminals?: readonly (string | { name: string; cwd?: string; argv?: string[] })[];
    /** 真实 core 在 keep 替换原进程时启动另一个探针，便于独立核对新实例。 */
    keepRecoveryProbe?: boolean;
    /** 只对真实 core 生效：按名字起刷屏终端（flood.py），`history` 行长历史后每秒 `rate` 字节。 */
    floods?: readonly { name: string; history: number; rate: number }[];
    /** 协议夹具可扣住 active 回复，并等待收到对应通道的 CLOSE。 */
    delayActiveAttach?: (address: string, closed: Promise<void>) => Promise<void> | undefined;
    /** 头几次 `terminal.run` 以失败回复（模拟 shell 启动失败）；只对夹具生效。 */
    failRuns?: number;
    /** 已连接的 `hc machine` 目标（SIGO-200）；只对夹具生效。`state` 可在用例里改动。 */
    machines?: readonly FixtureMachineOption[];
  } = {},
) {
  const sceneModes = {
    continuous: "scene-live",
    "one-shot": "scene-once",
    "resize-redraw": "scene-resize",
  };
  const sceneMode = typeof sceneMarkers === "string" ? sceneModes[sceneMarkers] : "scene";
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
    const recoveryMonitor = keepRecoveryProbe ? join(root, "r.sock") : undefined;
    if (recoveryMonitor) {
      const config = join(root, "herdr-core");
      mkdirSync(config, { recursive: true });
      writeFileSync(
        join(config, "config.toml"),
        `shell = ${JSON.stringify(["python3", probe, recoveryMonitor, ...(mode ? [mode] : [])])}\n`,
      );
    }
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
          ...(sceneMarkers ? [sceneMode, "0"] : mode ? [mode] : []),
        ),
      );
      expect(address).toBe("t7");
      const extraAddresses = extraTerminals.map((extra, index) => {
        const label = typeof extra === "string" ? extra : extra.name;
        const cwd = typeof extra === "string" ? undefined : extra.cwd;
        const { address } = JSON.parse(
          run(
            "run",
            "--bg",
            "--no-parent",
            "--no-notify",
            ...(cwd ? ["--cwd", cwd] : []),
            "--name",
            label,
            "python3",
            probe,
            join(root, `p${index}.sock`),
            ...(sceneMarkers ? [sceneMode, String(index + 1)] : []),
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
        serverStatus: () => run("server", "status", "--json"),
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
        recoveryMonitor,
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
        /** 模拟 core 断开订阅（重启 core）：文档保留，订阅连接断开，客户端重连后补读。 */
        disconnect: () => run("server", "restart"),
        /** 真实 core 看不到订阅连接数；只有协议夹具能给出。 */
        documentSubscribers: () => undefined,
        dedicatedDocumentSubscribers: () => undefined,
        reportAgent: undefined,
        setMachineState: undefined,
        setMachineIdentity: undefined,
        addMachineTerminal: undefined,
        targetProbe: undefined,
        writeTargetOutput: undefined,
        machineAddresses: undefined,
        writeMachineDocument: undefined,
        resizeTerminal: undefined,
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
  const targetKeys = new Map<string, string>();
  let document = { version: 0, value: null as unknown };
  // 订阅了共享文档的连接（SIGO-196）：doc.set 之后给它们发 `event`（只带名字和版本，和 core 一致）。
  type EventSub = { framed: boolean; channel: number | null };
  const docSubscribers = new Map<Socket, EventSub & { docs: readonly string[] }>();
  let seq = 0;
  function docMatches(name: string, pattern: string) {
    return pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern;
  }
  // 新建终端（terminal.run）开出的终端：地址从 t8 起，画面和 t7 共用同一份夹具输出。
  type FixtureTerminal = {
    address: string;
    name: string | null;
    state: "live" | "finished";
    argv?: string[];
    cwd?: string | null;
    labels?: Record<string, string>;
    title?: string;
    cols?: number;
    rows?: number;
    exitCode?: number | null;
    finishedAt?: number | null;
  };
  const extra = extraTerminals.map((terminal, index): FixtureTerminal => ({
    address: `t${index + 8}`,
    name: typeof terminal === "string" ? terminal : terminal.name,
    state: "live",
    ...(typeof terminal !== "string" && terminal.cwd && { cwd: terminal.cwd }),
    // argv 只对夹具生效：terminal.list 带上它，Companion 据此认程序（标签名）。
    ...(typeof terminal !== "string" && terminal.argv && { argv: terminal.argv }),
  }));
  const probeTerminal: FixtureTerminal = { address: "t7", name, state: "live" };
  const terminals: FixtureTerminal[] = [probeTerminal, ...extra];
  const agentFacts = new Map<
    string,
    {
      reported: true;
      status: { state: string; app?: string; kind?: string; msg?: string; title?: string } | null;
      created_ms: number;
      status_ms: number | null;
      turn: number;
    }
  >();
  if (agent) {
    agentFacts.set("t7", {
      reported: true,
      status: { state: agent.state, app: "fixture", title: name },
      created_ms: agent.createdMs,
      status_ms: agent.statusMs,
      turn: agent.turn,
    });
  }
  const terminalAgentFacts = (terminal: FixtureTerminal) => {
    const facts = agentFacts.get(terminal.address);
    return {
      ...(terminal === probeTerminal || facts ? { foreground: { cwd: terminal.cwd ?? "/" } } : {}),
      ...facts,
    };
  };
  const runs: FixtureTerminal[] = [];
  // 地址单调递增：rm 之后不复用旧地址，免得新终端顶替刚回收的那个，掩盖回收断言。
  let nextAddress = 8 + extra.length;
  type FixtureMachine = {
    name: string;
    id: string;
    state: string;
    since: number | null;
    why: string | null;
    terminals: FixtureTerminal[];
    exec: FixtureMachineOption["exec"];
    document?: { version: number; value: unknown } | undefined;
  };
  function machineTerminal(terminal: {
    address: string;
    name?: string;
    cwd?: string;
    title?: string;
    cols?: number;
    rows?: number;
  }): FixtureTerminal {
    const value: FixtureTerminal = {
      address: terminal.address,
      name: terminal.name ?? null,
      state: "live",
      labels: {},
      cols: terminal.cols ?? 200,
      rows: terminal.rows ?? 120,
    };
    if (terminal.cwd !== undefined) value.cwd = terminal.cwd;
    if (terminal.title) value.title = terminal.title;
    return value;
  }
  const machineState: FixtureMachine[] = machines.map((machine, index) => ({
    name: machine.name,
    id: machine.id ?? `machine-core-${index + 1}`,
    state: machine.state ?? "connected",
    since: machine.since ?? null,
    why: machine.why ?? null,
    terminals: (machine.terminals ?? [{ address: "t1", name: `${machine.name}-shell` }]).map(
      machineTerminal,
    ),
    exec: machine.exec,
    document: machine.document,
  }));
  let nextMachineAddress = 2;
  /** 拆开 `machine/t7`：没有前缀是本机终端。 */
  function locate(address: unknown) {
    if (typeof address !== "string") return undefined;
    const slash = address.indexOf("/");
    if (slash < 0) {
      return { machine: undefined, local: address, address };
    }
    const machine = machineState.find(({ name: label }) => label === address.slice(0, slash));
    if (!machine) return undefined;
    return { machine, local: address.slice(slash + 1), address };
  }
  // 注入的启动失败：用掉一次就恢复，便于验证重试。
  let failures = failRuns;
  let size = { cols: 80, rows: 24 };
  // 每条连接上收画面的那个通道：observe 通道；只开了接管通道的连接（Companion 的 active 流）收在接管通道上。
  // 客户端在同一条连接上先开 observe 通道、接管时再开 active 通道（SIGO-180），通道号按连接递增。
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
  const terminalSubscribers = new Map<Socket, EventSub>();
  function sendEventNotification(socket: Socket, sub: EventSub, payload: object) {
    if (socket.destroyed) return;
    const json = JSON.stringify(payload);
    // 与真实 hc 一致：独立事件通道是按行的 JSON 字节流，每条以换行结尾；控制通道 0 仍一帧一条。
    const channel = sub.channel ?? 0;
    socket.write(
      sub.framed
        ? fixtureFrame(channel, 0, Buffer.from(channel ? `${json}\n` : json))
        : `${json}\n`,
    );
  }
  function snapshotTerminals() {
    return [
      ...terminals.map((terminal) => ({
        ...terminal,
        ...terminalAgentFacts(terminal),
        ...(terminal.state === "finished" && {
          exit_code: terminal.exitCode ?? 0,
          ...(terminal.finishedAt != null && { finished_ms: terminal.finishedAt }),
        }),
      })),
      // `hc machine` 的终端也经本机 core 的订阅下发，地址带机器前缀（SIGO-200）；
      // 远端 core 断开时不列。
      ...machineState.flatMap((machine) =>
        machine.state === "connected"
          ? machine.terminals.map((terminal) => ({
              address: `${machine.name}/${terminal.address}`,
              name: terminal.name,
              state: terminal.state,
              ...(terminal.cwd && { foreground: { cwd: terminal.cwd } }),
              ...(terminal.title && { title: terminal.title }),
              ...(terminal.state === "finished" && {
                exit_code: terminal.exitCode ?? 0,
                ...(terminal.finishedAt != null && { finished_ms: terminal.finishedAt }),
              }),
            }))
          : [],
      ),
    ];
  }
  function broadcastTerminalEvent(type: string, terminal: string, data: unknown) {
    const payload = {
      jsonrpc: "2.0",
      method: "event",
      params: { seq: ++seq, type, terminal, data },
    };
    for (const [subscriber, sub] of terminalSubscribers) {
      sendEventNotification(subscriber, sub, payload);
    }
  }
  // 经机器前缀 attach 的连接：目标机断线时要一起断开，客户端的窗格才会显示断线并停止收输入。
  const machineViewers = new Map<Socket, string>();
  /** 每条 viewer socket 对应的完整终端地址（本机如 `t7`，机器如 `alpha/t1`），用于定向输出刷新。 */
  const viewerAddress = new Map<Socket, string>();
  function formatMachines() {
    return machineState.map((machine) => ({
      name: machine.name,
      id: machine.id,
      state: machine.state,
      since_ms: machine.since,
      why: machine.why,
      host: "fixture-machine",
      // 夹具不代表任何真实 hc 版本：不要写死当前版本，免得升级 hc 后这条事实跟着漂移。
      version: "0.0.0-fixture",
      target: "fixture",
      session: null,
      temporary: false,
      via: false,
      keeps_running_after_logout: null,
      logout_linger_user: null,
    }));
  }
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
      docSubscribers.delete(socket);
      terminalSubscribers.delete(socket);
      machineViewers.delete(socket);
      viewerAddress.delete(socket);
    });
    let framed = false;
    let nextChannel = 1;
    const observeChannels = new Set<number>();
    const activeChannels = new Set<number>();
    const channelAddress = new Map<number, string>();
    const activeCloses = new Map<number, () => void>();
    let pending = Buffer.alloc(0);
    socket.on("data", async (chunk) => {
      if (typeof chunk === "string") {
        socket.destroy(new TypeError("core 协议夹具只接收字节流。"));
        return;
      }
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
            const text = payload.toString();
            keys += text;
            const addr = channelAddress.get(channel);
            if (addr) targetKeys.set(addr, (targetKeys.get(addr) ?? "") + text);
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
            channelAddress.delete(channel);
            activeCloses.get(channel)?.();
            activeCloses.delete(channel);
            const termSub = terminalSubscribers.get(socket);
            if (termSub?.channel === channel) {
              terminalSubscribers.delete(socket);
              socket.write(fixtureFrame(channel, 2, Buffer.alloc(0)));
            }
            const docSub = docSubscribers.get(socket);
            if (docSub?.channel === channel) {
              docSubscribers.delete(socket);
              socket.write(fixtureFrame(channel, 2, Buffer.alloc(0)));
            }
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
        // 机器目标不可达时按 core 的方式回 `unavailable`：attach/get/label 都不能继续，客户端据此显示断线。
        const fail = (kind: string) => {
          const json = JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, data: { kind } },
          });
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
          const listed = (terminal: FixtureTerminal, remote: FixtureMachine | undefined) => ({
            address: remote ? `${remote.name}/${terminal.address}` : terminal.address,
            name: terminal.name,
            state: terminal.state,
            ...(terminal.cwd ? { cwd: terminal.cwd } : {}),
            ...(terminal.title ? { title: terminal.title } : {}),
            ...(terminal.argv ? { argv: terminal.argv } : {}),
            ...(terminal.state === "finished" && {
              exit_code: terminal.exitCode ?? 0,
              ...(terminal.finishedAt != null && { finished_ms: terminal.finishedAt }),
            }),
            ...(!remote && agentFacts.get(terminal.address)?.status
              ? { status: agentFacts.get(terminal.address)?.status }
              : {}),
          });
          reply({
            terminals: [
              ...terminals
                .filter(({ state }) => params.all === true || state === "live")
                .map((terminal) => listed(terminal, undefined)),
              ...machineState.flatMap((machine) =>
                machine.state === "connected"
                  ? machine.terminals
                      .filter(({ state }) => params.all === true || state === "live")
                      .map((terminal) => listed(terminal, machine))
                  : [],
              ),
            ],
            machines: formatMachines(),
          });
        } else if (method === "machine.list") {
          reply({ machines: formatMachines() });
        } else if (method === "terminal.run") {
          if (failures > 0) {
            failures -= 1;
            fail("failed");
            continue;
          }
          const targetMachine =
            typeof params.on === "string"
              ? machineState.find(({ name: label }) => label === params.on)
              : undefined;
          if (
            typeof params.on === "string" &&
            (!targetMachine || targetMachine.state !== "connected")
          ) {
            fail("unavailable");
            continue;
          }
          const terminal: FixtureTerminal = {
            address: targetMachine ? `t${nextMachineAddress++}` : `t${nextAddress++}`,
            name: params.name ?? null,
            state: "live",
            argv: params.argv,
            cwd: params.cwd,
            labels: params.labels,
          };
          (targetMachine?.terminals ?? terminals).push(terminal);
          if (!targetMachine) runs.push(terminal);
          const fullAddress = targetMachine
            ? `${targetMachine.name}/${terminal.address}`
            : terminal.address;
          reply({ address: fullAddress });
          broadcastTerminalEvent("created", fullAddress, {
            address: fullAddress,
            name: terminal.name,
            state: terminal.state,
            ...(terminal.cwd ? { cwd: terminal.cwd } : {}),
            ...(terminal.title ? { title: terminal.title } : {}),
            labels: terminal.labels ?? {},
          });
        } else if (method === "terminal.kill" || method === "terminal.rm") {
          const located = locate(params.terminal);
          const pool = located?.machine ? located.machine.terminals : terminals;
          const index = pool.findIndex(
            ({ address }) => address === (located?.local ?? params.terminal),
          );
          const terminal = pool[index];
          if (!terminal) {
            fail("not_found");
            continue;
          }
          const fullAddress = located?.address ?? terminal.address;
          if (method === "terminal.kill") {
            terminal.state = "finished";
            terminal.exitCode = 0;
            terminal.finishedAt = Date.now();
            reply(terminal);
            broadcastTerminalEvent("finished", fullAddress, {
              exit_code: terminal.exitCode,
              finished_ms: terminal.finishedAt,
              reason: "killed",
              signal: "SIGKILL",
            });
          } else {
            pool.splice(index, 1);
            reply({ removed: terminal.address });
            broadcastTerminalEvent("removed", fullAddress, null);
          }
        } else if (method === "terminal.label") {
          // 停放窗格清共享标签（SIGO-197）：`key=` 移除，其余设置。
          const located = locate(params.terminal);
          if (located?.machine && located.machine.state !== "connected") {
            fail("unavailable");
            continue;
          }
          const terminal = (located?.machine ? located.machine.terminals : terminals).find(
            ({ address }) => address === (located?.local ?? params.terminal),
          );
          if (!terminal) {
            fail("not_found");
            continue;
          }
          const labels = { ...terminal.labels };
          for (const [key, value] of Object.entries(params.labels as Record<string, string>)) {
            if (value) labels[key] = value;
            else delete labels[key];
          }
          terminal.labels = labels;
          reply({ address: terminal.address, state: terminal.state, labels });
          broadcastTerminalEvent("labels", located?.address ?? terminal.address, { labels });
        } else if (method === "events.subscribe") {
          // Companion 的共享实时投影与 Agent 投影订阅：支持 framed 独立事件通道（channel >= 1）与 plain 回退。
          // 只订共享文档的订阅（SIGO-196）按 core 的规则给空终端快照，之后每次 doc.set 再发一条 doc 事件。
          const docs = Array.isArray(params.docs) ? (params.docs as string[]) : [];
          const documentOnly = docs.length > 0;
          const eventChannel = framed ? nextChannel++ : null;
          if (documentOnly) docSubscribers.set(socket, { framed, channel: eventChannel, docs });
          else terminalSubscribers.set(socket, { framed, channel: eventChannel });
          reply({
            channel: eventChannel,
            seq,
            terminals: documentOnly ? [] : snapshotTerminals(),
          });
        } else if (method === "terminal.get") {
          // 单个终端的事实（重新运行沿用已结束终端的 argv、cwd、名字和 labels）。
          const located = locate(params.terminal);
          if (located?.machine && located.machine.state !== "connected") {
            fail("unavailable");
            continue;
          }
          const terminal = (located?.machine ? located.machine.terminals : terminals).find(
            ({ address }) => address === (located?.local ?? params.terminal),
          );
          if (!terminal) {
            fail("not_found");
            continue;
          }
          reply({
            address: located?.machine
              ? `${located.machine.name}/${terminal.address}`
              : terminal.address,
            name: terminal.name,
            state: terminal.state,
            argv: terminal.argv ?? ["/bin/sh"],
            ...(terminal.cwd != null && { cwd: terminal.cwd }),
            cols: terminal.cols ?? size.cols,
            rows: terminal.rows ?? size.rows,
            labels: terminal.labels ?? {},
            keep: false,
            ...(!located?.machine ? terminalAgentFacts(terminal) : {}),
            ...(terminal.state === "finished" && {
              exit_code: terminal.exitCode ?? 0,
              ...(terminal.finishedAt != null && { finished_ms: terminal.finishedAt }),
            }),
          });
        } else if (method === "machine.exec") {
          const machine =
            typeof params.on === "string"
              ? machineState.find(({ name: label }) => label === params.on)
              : undefined;
          if (typeof params.on === "string" && (!machine || machine.state !== "connected")) {
            fail("machine_unknown");
            continue;
          }
          const result = machine?.exec
            ? await machine.exec(params)
            : { code: 1, stdout: "", stderr: "" };
          reply({
            code: result.code,
            stdout: Buffer.from(result.stdout ?? "").toString("base64"),
            stderr: Buffer.from(result.stderr ?? "").toString("base64"),
            timed_out: false,
            truncated: false,
          });
        } else if (method === "doc.get") {
          expect(params.name).toBe("herdr-app");
          const machine =
            typeof params.on === "string"
              ? machineState.find(({ name: label }) => label === params.on)
              : undefined;
          if (typeof params.on === "string" && (!machine || machine.state !== "connected")) {
            fail("unavailable");
            continue;
          }
          reply(machine ? (machine.document ?? { version: 0, value: null }) : document);
        } else if (method === "doc.set") {
          expect(params.name).toBe("herdr-app");
          const machine =
            typeof params.on === "string"
              ? machineState.find(({ name: label }) => label === params.on)
              : undefined;
          if (typeof params.on === "string" && (!machine || machine.state !== "connected")) {
            fail("unavailable");
            continue;
          }
          if (machine) {
            const current = machine.document ?? { version: 0, value: null };
            if (params.version !== current.version) {
              fail("conflict");
              continue;
            }
            machine.document = { version: current.version + 1, value: params.value };
            reply({ version: machine.document.version });
            continue;
          }
          if (params.version !== document.version) {
            fail("conflict");
          } else {
            document = { version: document.version + 1, value: params.value };
            reply({ version: document.version });
            seq += 1;
            const docPayload = {
              jsonrpc: "2.0",
              method: "event",
              params: {
                seq,
                type: "doc",
                terminal: "",
                data: { name: "herdr-app", version: document.version },
              },
            };
            for (const [subscriber, sub] of docSubscribers)
              if (sub.docs.some((pattern) => docMatches("herdr-app", pattern)))
                sendEventNotification(subscriber, sub, docPayload);
            for (const [subscriber, sub] of terminalSubscribers)
              sendEventNotification(subscriber, sub, docPayload);
          }
        } else if (method === "terminal.keys" || method === "terminal.send") {
          const target = terminals.find(({ address }) => address === params.terminal);
          if (!target) {
            fail("not_found");
            continue;
          }
          if (target.state !== "live") {
            fail("finished");
            continue;
          }
          if (method === "terminal.keys") {
            const list: unknown = params.keys;
            if (Array.isArray(list)) {
              for (const item of list) {
                if (typeof item === "string") keys += item === "enter" ? "\r" : item;
              }
            }
          } else if (typeof params.text === "string") {
            keys += `${params.text}\r`;
          }
          for (const viewer of viewers.keys()) paint(viewer);
          reply({ status: null, turn: 0 });
        } else if (method === "terminal.read") {
          const located = locate(params.terminal);
          if (located?.machine && located.machine.state !== "connected") {
            fail("unavailable");
            continue;
          }
          const terminal = (located?.machine ? located.machine.terminals : terminals).find(
            ({ address }) => address === (located?.local ?? params.terminal),
          );
          if (!terminal) {
            fail("not_found");
            continue;
          }
          reply({ text: "" });
        } else {
          expect(method).toBe("terminal.attach");
          const attached = locate(params.terminal);
          if (attached?.machine && attached.machine.state !== "connected") {
            fail("unavailable");
            continue;
          }
          const machineTerminal = attached?.machine
            ? attached.machine.terminals.find(({ address }) => address === attached.local)
            : undefined;
          // 终端不存在时按 core 的方式回 not_found（客户端会跳过；真实 core 不会回一条看起来成功的 attach）。
          if (
            attached?.machine
              ? machineTerminal === undefined
              : !terminals.some(({ address }) => address === params.terminal)
          ) {
            fail("not_found");
            continue;
          }
          // 经机器转发时远端 core 不理解 resize 通知：回 false、不主动发 RESIZE，观察方自己跟踪尺寸。
          const remote = Boolean(attached?.machine);
          const notifications = remote ? false : params.observe;
          // 只有 observe 通道协商尺寸通知；接管通道（SIGO-180）不带这个字段，等同 false。
          expect(remote || (params.resize_notifications ?? false) === notifications).toBe(true);
          const channel = nextChannel++;
          if (!params.observe && delayActiveAttach) {
            let notifyClose = () => {};
            const closed = new Promise<void>((resolve) => {
              notifyClose = resolve;
            });
            const delay = delayActiveAttach(params.terminal, closed);
            if (delay) {
              activeCloses.set(channel, notifyClose);
              await delay;
              if (socket.destroyed) return;
            }
          }
          reply({
            channel,
            resize_notifications: notifications,
            terminal: {
              address: params.terminal,
              cols: machineTerminal?.cols ?? size.cols,
              rows: machineTerminal?.rows ?? size.rows,
            },
          });
          const grid = Buffer.alloc(4);
          channelAddress.set(channel, params.terminal);
          if (params.observe) observeChannels.add(channel);
          else activeChannels.add(channel);
          // 收画面的通道：有 observe 通道就用它，否则用这条接管通道（Companion 的 active 流）。
          if (params.observe || !viewers.has(socket)) {
            viewers.set(socket, channel);
            viewerAddress.set(socket, params.terminal);
          }
          if (!params.observe) resizeViewers({ cols: params.cols, rows: params.rows });
          grid.writeUInt16LE(size.cols);
          grid.writeUInt16LE(size.rows, 2);
          if (params.observe && !remote) socket.write(fixtureFrame(channel, 3, grid));
          if (attached?.machine) machineViewers.set(socket, attached.machine.name);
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
    /** 模拟 core 断开文档订阅：现有订阅连接关闭，重连后照常收到新快照。 */
    disconnect() {
      for (const subscriber of docSubscribers.keys()) subscriber.destroy();
      docSubscribers.clear();
      // 通知全量事件订阅方重同步机器目标与终端列表。
      seq += 1;
      const missedPayload = {
        jsonrpc: "2.0",
        method: "missed",
        params: { seq, terminals: snapshotTerminals() },
      };
      for (const [subscriber, sub] of terminalSubscribers) {
        sendEventNotification(subscriber, sub, missedPayload);
      }
    },
    /** 当前到 core 的可接收文档事件的订阅数（共享全量事件订阅与独立文档订阅之和）。 */
    documentSubscribers: () => docSubscribers.size + terminalSubscribers.size,
    /** 仅统计独立 `events.subscribe({ docs })` 连接数（SIGO-261 接入共享事件源后应为 0）。 */
    dedicatedDocumentSubscribers: () => docSubscribers.size,
    /** 更新协议夹具终端的 Agent 状态；`notify !== false` 时同步推送 core 的 `status` 事件（不含 status_ms）。 */
    reportAgent(
      address: string,
      status: { state: string; app?: string; kind?: string; msg?: string; title?: string } | null,
      options: { turn?: number; statusMs?: number; createdMs?: number; notify?: boolean } = {},
    ) {
      const existing = agentFacts.get(address);
      const next = {
        reported: true as const,
        status,
        created_ms: options.createdMs ?? existing?.created_ms ?? 1_000,
        status_ms: options.statusMs ?? Date.now(),
        turn: options.turn ?? (existing?.turn ?? 0) + 1,
      };
      agentFacts.set(address, next);
      if (options.notify !== false) {
        broadcastTerminalEvent("status", address, {
          records: {},
          reported: true,
          status,
        });
      }
    },
    writeOutput(value: string) {
      for (const [viewer, channel] of viewers)
        viewer.write(fixtureFrame(channel, 0, Buffer.from(value)));
    },
    update(value: string) {
      keys += value;
      for (const viewer of viewers.keys()) paint(viewer);
    },
    /** 改 `hc machine` 目标的连接状态（SIGO-200）：断线、重连和身份冲突的用例用它。 */
    setMachineState(name: string, state: string, since: number | null = null) {
      const machine = machineState.find((candidate) => candidate.name === name);
      if (!machine) throw new Error(`Unknown fixture machine: ${name}`);
      machine.state = state;
      machine.since = since;
      for (const subscriber of docSubscribers.keys()) subscriber.destroy();
      docSubscribers.clear();
      // 通知全量事件订阅方重同步机器目标与终端列表。
      seq += 1;
      const missedPayload = {
        jsonrpc: "2.0",
        method: "missed",
        params: { seq, terminals: snapshotTerminals() },
      };
      for (const [subscriber, sub] of terminalSubscribers) {
        sendEventNotification(subscriber, sub, missedPayload);
      }
      // 真实 core 的机器断线会结束转发连接；夹具同样断开该机器的 attach，窗格才会显示断线并停止收输入。
      if (state !== "connected") {
        for (const [viewer, target] of machineViewers) {
          if (target !== name) continue;
          machineViewers.delete(viewer);
          viewer.destroy();
        }
      }
    },
    /** 变更同址/同名机器目标的永久 id（SIGO-259）：验证身份变化不会把旧目标绑定到同址新 core。 */
    setMachineIdentity(
      name: string,
      id: string,
      options?: {
        state?: string;
        since?: number | null;
        why?: string | null;
        terminals?: readonly { address: string; name?: string; cwd?: string }[];
      },
    ) {
      const machine = machineState.find((candidate) => candidate.name === name);
      if (!machine) throw new Error(`Unknown fixture machine: ${name}`);
      machine.id = id;
      if (options?.state !== undefined) machine.state = options.state;
      if (options?.since !== undefined) machine.since = options.since;
      if (options?.why !== undefined) machine.why = options.why;
      if (options?.terminals) {
        machine.terminals = options.terminals.map(machineTerminal);
      }
      for (const [viewer, target] of machineViewers) {
        if (target !== name) continue;
        machineViewers.delete(viewer);
        viewer.destroy();
      }
      seq += 1;
      const missedPayload = {
        jsonrpc: "2.0",
        method: "missed",
        params: { seq, terminals: snapshotTerminals() },
      };
      for (const [subscriber, sub] of terminalSubscribers) {
        sendEventNotification(subscriber, sub, missedPayload);
      }
    },
    /** 在夹具机器上新增一个终端（用于模拟断线期间远端变化，恢复后对齐快照）。 */
    addMachineTerminal(name: string, terminal: { address: string; name?: string; cwd?: string }) {
      const machine = machineState.find((candidate) => candidate.name === name);
      if (!machine) throw new Error(`Unknown fixture machine: ${name}`);
      machine.terminals.push(machineTerminal(terminal));
    },
    /** 定向读取某个终端地址（如 `t7`、`alpha/t1`、`beta/t1`）收到的按键 hex。 */
    targetProbe(address: string): { keys: string } {
      return { keys: Buffer.from(targetKeys.get(address) ?? "").toString("hex") };
    },
    /** 只向附着了指定终端地址的 viewer 推送新画面输出。 */
    writeTargetOutput(address: string, value: string): number {
      let sent = 0;
      for (const [viewer, channel] of viewers) {
        if (viewerAddress.get(viewer) !== address) continue;
        viewer.write(fixtureFrame(channel, 0, Buffer.from(value)));
        sent += 1;
      }
      return sent;
    },
    /** 改一个终端的行列：本机终端照 core 的 RESIZE 通知，机器终端只改事实（观察方要自己轮询）。 */
    resizeTerminal(address: string, cols: number, rows: number) {
      const located = locate(address);
      const terminal = (located?.machine ? located.machine.terminals : terminals).find(
        ({ address: candidate }) => candidate === (located?.local ?? address),
      );
      if (!terminal) throw new Error(`Unknown fixture terminal: ${address}`);
      terminal.cols = cols;
      terminal.rows = rows;
      if (!located?.machine) resizeViewers({ cols, rows });
    },
    /** 夹具机器上的终端地址（不带机器前缀）。 */
    machineAddresses(name: string): string[] {
      return (
        machineState
          .find((candidate) => candidate.name === name)
          ?.terminals.map(({ address }) => address) ?? []
      );
    },
    /** 目标机上直接改共享布局（不经过本机 core），用来模拟断线期间远端被别的客户端写入。 */
    writeMachineDocument(name: string, value: unknown): number {
      const machine = machineState.find((candidate) => candidate.name === name);
      if (!machine) throw new Error(`Unknown fixture machine: ${name}`);
      const version = (machine.document?.version ?? 0) + 1;
      machine.document = { version, value };
      return version;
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

/**
 * 验收截图的默认去处：主检出的 `.scratch/ticket/<票号>/`（gitignore），不写会被 `finally` 删掉的临时根。
 * `SIGO_EVIDENCE_DIR` 覆盖时原样使用。在 worktree 里运行时经 `git rev-parse --git-common-dir` 回到主检出，
 * 免得 worktree 删除后证据一起消失。
 */
export function evidenceDir(ticket: string): string {
  if (process.env.SIGO_EVIDENCE_DIR) {
    mkdirSync(process.env.SIGO_EVIDENCE_DIR, { recursive: true });
    return process.env.SIGO_EVIDENCE_DIR;
  }
  let root = process.cwd();
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (common) root = dirname(resolve(root, common));
  } catch {
    // 不在 Git 检出里（例如解压后的评测环境）：退回当前目录。
  }
  const directory = join(root, ".scratch", "ticket", ticket);
  mkdirSync(directory, { recursive: true });
  return directory;
}

/**
 * 断言文档版本在至少一个轮询周期（默认 6 秒，覆盖 5 秒布局轮询）内保持为 `expected`。
 * 版本在窗口内改变时立即失败并报出改动值，不用固定 sleep 再单次比较。
 */
export async function expectStableVersion(
  readVersion: () => Promise<number>,
  expected: number,
  { windowMs = 6_000, timeoutMs = 20_000 } = {},
) {
  const started = Date.now();
  await expect
    .poll(
      async () => {
        const version = await readVersion();
        if (version !== expected)
          throw new Error(`文档版本在 ${windowMs}ms 内从 ${expected} 变成 ${version}。`);
        return Date.now() - started >= windowMs;
      },
      { timeout: timeoutMs, intervals: [500] },
    )
    .toBe(true);
}

export async function readProbe(path: string) {
  const socket = createConnection(path).setEncoding("utf8");
  let json = "";
  for await (const chunk of socket) json += chunk;
  return JSON.parse(json) as {
    pid: number;
    grid: [number, number];
    keys: string;
    tick?: number;
    firstKeyAt?: number;
    resizeRedraws?: number;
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

/**
 * Playwright 定位用：只选露在前面的元素。工作台按电脑、core 分层常挂（ADR-0028），藏起来的层只用 clip-path
 * 裁掉、照常排版，`:visible` 仍算它可见；层里后台的 Space、标签则是 `hidden`。接在选择器后面两样都排除。
 */
export const SHOWN = ":not([data-layer-hidden] *):visible";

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
  // 单画布（ADR-0028）下页面有舞台画布和每窗格的占位画布：默认读露在前面的唯一那个窗格的占位画布。
  return (canvas = page.locator(`.terminal-viewport canvas${SHOWN}`)) =>
    canvas
      .evaluate(
        async (canvas) => {
          // Rust 渲染器（SIGO-187 起桌面默认）在 Worker 里画，拦不到 fillText：改读它画上的视口文字（常驻开发埋点）。
          const host: unknown = Reflect.get(window, "sigoTerminalScreen");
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

/** 把 startCore 的主探针放入共享布局，使用完整窗格入口验收。 */
export async function seedSinglePaneSpace(socketPath: string) {
  const reply = await layoutRpc(socketPath, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "probe-space",
          name: "探针 Space",
          folder: "",
          tabs: [
            {
              id: "probe-tab",
              name: "探针标签",
              root: { id: "probe-pane", type: "block", content: { terminal: "t7" } },
            },
          ],
        },
      ],
    },
  });
  expect(reply.result).toEqual({ version: 1 });
}
