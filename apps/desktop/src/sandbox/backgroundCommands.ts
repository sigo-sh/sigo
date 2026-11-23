import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  DESKTOP_BACKGROUND_LOG_MAX_BYTES,
  DESKTOP_BACKGROUND_MAX_DURATION_MS,
  DESKTOP_BACKGROUND_MAX_RUNNING,
  DESKTOP_BACKGROUND_OUTPUT_MAX_CHARS,
  DESKTOP_BACKGROUND_RETENTION_MS,
  desktopBackgroundSummary,
  type DesktopBackgroundKilledReason,
  type DesktopBackgroundListItem,
  type DesktopBackgroundOutputChunk,
  type DesktopBackgroundState,
  type DesktopBackgroundStatus,
  type DesktopBackgroundStoppedBy,
} from "@sigla/execution-target/server";

import type { BackgroundFinished, BackgroundPort, BackgroundRunning } from "../executor/ports";
import { headChars, logLayout, LogWriter, readLogRange, tailChars } from "./backgroundLog";

/**
 * 后台命令的沙箱启动器与落盘日志（规格 `docs/bot/desktop-node.md` §5.4.1，ADR-0277 §2–§4，SIGLA-2256）：
 *
 *   sigla-sandbox-spawn /usr/bin/sandbox-exec -p <H2 profile> /bin/zsh -lc <command>
 *
 * 同前台命令（`commandRunner.ts`）一样自成会话 / 进程组、stdin `/dev/null`、净化环境、带继承的 fd 3 标记文件做残留扫描；不同在：
 *
 * - 调用立即返回 `{ commandId, startedAt }`，命令继续跑，最长 6 h（到点整组回收，`max_duration`）；每台在跑 ≤ 3 条；
 * - stdout / stderr 合并落盘到 `<dir>/<commandId>/`（userData 内，受 H2 保护）：头 32 MiB 一个文件 + 尾部 4 段各 8 MiB 轮转，单条
 *   ≤ 64 MiB 保头尾；读输出按「逻辑字节偏移」做游标，丢掉的中段报 `skippedBytes`；
 * - 每条一个 `meta.json`（原子写）：执行器崩溃 / Sigla 退出后，下次启动按它补记终态（`app_quit`，或崩溃前已请求的回收原因）、
 *   按标记文件扫出还活着的进程一律 SIGKILL，并把终态交给 DO（离线缓存到 DO 回执为止）；
 * - 结束后保留 24 h，过期（且已交给 DO）的目录删掉。
 */

export interface BackgroundStoreOptions {
  /** 执行器的后台命令目录（userData 内，main 建好 0700）。 */
  readonly dir: string;
  readonly spawnPath: string;
  readonly sandboxExec?: string;
  readonly profile: string;
  readonly env: Readonly<Record<string, string>>;
  readonly procsPath: string;
  readonly now?: () => number;
  /** 测试可缩：单条最长、回收宽限、日志上限（头 / 尾每段 / 段数）、每台在跑上限。 */
  readonly maxDurationMs?: number;
  readonly killGraceMs?: number;
  readonly headMaxBytes?: number;
  readonly segmentBytes?: number;
  readonly tailSegments?: number;
  readonly maxRunning?: number;
}

type Meta = {
  readonly v: 1;
  readonly commandId: string;
  readonly botId: string;
  readonly command: string;
  readonly cwd: string;
  readonly summary: string;
  readonly startedAt: string;
  readonly pgid: number;
  state: DesktopBackgroundState;
  exitCode: number | null;
  killedReason: DesktopBackgroundKilledReason | null;
  endedAt: string | null;
  /** 已请求回收但还没收尾（崩溃后补记终态用它，没有 = `app_quit`）。 */
  pendingKill: DesktopBackgroundKilledReason | null;
  /** DO 已回执。 */
  delivered: boolean;
  leftoverProcesses: number;
};

type Live = {
  meta: Meta;
  readonly child: ChildProcess;
  readonly log: LogWriter;
  readonly done: Promise<void>;
  maxTimer: NodeJS.Timeout | null;
  /** 顶层进程已退出（在收尾）：此后的停止不再改写终态（自己退出的不记成被停）。 */
  exited: boolean;
  killTimer: NodeJS.Timeout | null;
};

const META = "meta.json";
const MARKER = "marker";
/** 读输出时每次从盘上拿多少字节（够 16,000 个 4 字节字符）。 */
const READ_WINDOW_BYTES = DESKTOP_BACKGROUND_OUTPUT_MAX_CHARS * 4;
/** 没交给 DO 的终态最多留多久（DO 一直连不上也不无限占盘）。 */
const UNDELIVERED_MAX_MS = 7 * 24 * 60 * 60 * 1_000;
const SCAN_TIMEOUT_MS = 5_000;
/** 6 h 上限的检查间隔（按墙钟比对，醒来后最多晚这么久回收）。 */
const MAX_DURATION_CHECK_MS = 60_000;

export function createBackgroundStore(options: BackgroundStoreOptions): BackgroundStore {
  return new BackgroundStore(options);
}

export class BackgroundStore implements BackgroundPort {
  private readonly options: BackgroundStoreOptions;
  private readonly now: () => number;
  private readonly live = new Map<string, Live>();
  /** 正在起（还没进 `live`）的条数：和 `live` 一起算上限，免得同时放行的两条都判成「还有空位」。 */
  private starting = 0;
  /** 只有一个订阅者（当前的执行器核心；重新认领换了核心就换掉）。 */
  private finishedListener: ((finished: BackgroundFinished) => void) | null = null;
  private runningListener: ((running: readonly BackgroundRunning[]) => void) | null = null;
  private readonly limits: { head: number; segment: number; segments: number };

  constructor(options: BackgroundStoreOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    const half = DESKTOP_BACKGROUND_LOG_MAX_BYTES / 2;
    const segments = options.tailSegments ?? 4;
    this.limits = {
      head: options.headMaxBytes ?? half,
      segment: options.segmentBytes ?? half / segments,
      segments,
    };
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
  }

  /**
   * 启动时调一次（ADR-0277 §4「Sigla 退出、执行器崩溃 → 整组回收」）：上次留下的 `running` 一律按标记文件扫出还活着的进程
   * SIGKILL、补记终态；顺带清掉过期目录。回补记的条数。
   */
  async recover(): Promise<number> {
    let recovered = 0;
    for (const meta of this.allMeta()) {
      if (meta.state !== "running" || this.live.has(meta.commandId)) continue;
      const killed = await this.killMarker(meta.commandId);
      meta.state = "killed";
      meta.killedReason = meta.pendingKill ?? "app_quit";
      meta.exitCode = null;
      meta.endedAt = new Date(this.now()).toISOString();
      meta.leftoverProcesses = killed;
      this.writeMeta(meta);
      recovered += 1;
    }
    this.cleanup();
    return recovered;
  }

  async start(request: {
    readonly command: string;
    readonly cwd: string;
    readonly botId: string;
  }): ReturnType<BackgroundPort["start"]> {
    if (
      this.live.size + this.starting >=
      (this.options.maxRunning ?? DESKTOP_BACKGROUND_MAX_RUNNING)
    )
      return { ok: false, error: "background_limit" };
    this.starting += 1;
    try {
      return await this.spawnCommand(request);
    } finally {
      this.starting -= 1;
    }
  }

  private async spawnCommand(request: {
    readonly command: string;
    readonly cwd: string;
    readonly botId: string;
  }): ReturnType<BackgroundPort["start"]> {
    const commandId = randomUUID();
    const dir = join(this.options.dir, commandId);
    mkdirSync(dir, { mode: 0o700 });
    const markerFd = openSync(join(dir, MARKER), "w", 0o600);
    const child = spawn(
      this.options.spawnPath,
      [
        this.options.sandboxExec ?? "/usr/bin/sandbox-exec",
        "-p",
        this.options.profile,
        "/bin/zsh",
        "-lc",
        request.command,
      ],
      {
        cwd: request.cwd,
        env: { ...this.options.env },
        detached: true,
        stdio: ["ignore", "pipe", "pipe", markerFd],
      },
    );
    closeSync(markerFd);
    const spawned = await new Promise<boolean>((resolve) => {
      child.once("spawn", () => resolve(true));
      child.once("error", () => resolve(false));
    });
    if (!spawned || child.pid === undefined) {
      rmSync(dir, { recursive: true, force: true });
      return { ok: false, error: "unavailable", reason: "spawn_missing" };
    }
    const startedAt = new Date(this.now()).toISOString();
    const meta: Meta = {
      v: 1,
      commandId,
      botId: request.botId,
      command: request.command,
      cwd: request.cwd,
      summary: desktopBackgroundSummary(request.command),
      startedAt,
      pgid: child.pid,
      state: "running",
      exitCode: null,
      killedReason: null,
      endedAt: null,
      pendingKill: null,
      delivered: false,
      leftoverProcesses: 0,
    };
    this.writeMeta(meta);
    const log = new LogWriter(dir, this.limits);
    child.stdout?.on("data", (chunk: Buffer) => log.write(chunk));
    child.stderr?.on("data", (chunk: Buffer) => log.write(chunk));
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const live: Live = { meta, child, log, done, maxTimer: null, killTimer: null, exited: false };
    // 6 h 按墙钟算：Node 的定时器走单调时钟，合盖睡眠期间不走，单个长定时器会把睡掉的时间排除在外。
    const maxDurationMs = this.options.maxDurationMs ?? DESKTOP_BACKGROUND_MAX_DURATION_MS;
    const deadline = Date.parse(startedAt) + maxDurationMs;
    live.maxTimer = setInterval(
      () => {
        if (this.now() >= deadline) this.terminate(live, "max_duration");
      },
      Math.min(MAX_DURATION_CHECK_MS, maxDurationMs),
    );
    // 🔴 同前台命令：用 `exit` 不用 `close`（后台子孙继承管道，`close` 要等它们全退）。
    child.on("exit", (code, signal) => {
      live.exited = true;
      const exitCode = code ?? (signal === null ? 1 : 128 + signalNumber(signal));
      void this.settle(live, exitCode).then(resolveDone);
    });
    this.live.set(commandId, live);
    this.emitRunning();
    return { ok: true, commandId, startedAt };
  }

  output(
    botId: string,
    commandId: string,
    cursor: number | null,
  ): DesktopBackgroundOutputChunk | null {
    const meta = this.ownedMeta(botId, commandId);
    if (meta === null) return null;
    const dir = join(this.options.dir, commandId);
    const layout = logLayout(dir, this.limits);
    // 没给游标 = 最新的那一段（尾部）：从尾往前取一窗，按字符截到 16,000。
    if (cursor === null) {
      // 有尾段时只取尾段（中段可能丢过，不和头拼）；没有尾段就是头文件的末尾。
      const start =
        layout.segments.length > 0
          ? Math.max(layout.firstTail, layout.total - READ_WINDOW_BYTES)
          : Math.max(0, layout.total - READ_WINDOW_BYTES);
      const bytes = readLogRange(dir, layout, this.limits, start, layout.total - start);
      const text = tailChars(bytes, DESKTOP_BACKGROUND_OUTPUT_MAX_CHARS);
      return {
        ...statusOf(meta),
        commandId,
        output: text,
        nextCursor: layout.total,
        skippedBytes: 0,
      };
    }
    let from = Math.min(cursor, layout.total);
    let skippedBytes = 0;
    // 游标落在丢掉的中段：挪到尾部第一段，报跳过了多少。
    if (from >= layout.headSize && from < layout.firstTail) {
      skippedBytes = layout.firstTail - from;
      from = layout.firstTail;
    }
    const end = from < layout.headSize ? layout.headSize : layout.total;
    const bytes = readLogRange(
      dir,
      layout,
      this.limits,
      from,
      Math.min(READ_WINDOW_BYTES, end - from),
    );
    const complete =
      (from < layout.headSize && layout.total > layout.headSize) || meta.state !== "running";
    const { text, consumed } = headChars(bytes, DESKTOP_BACKGROUND_OUTPUT_MAX_CHARS, complete);
    const nextCursor = from + consumed;

    return { ...statusOf(meta), commandId, output: text, nextCursor, skippedBytes };
  }

  async stop(
    commandId: string,
    _by: DesktopBackgroundStoppedBy,
    botId: string | null,
  ): ReturnType<BackgroundPort["stop"]> {
    const meta = botId === null ? this.readMeta(commandId) : this.ownedMeta(botId, commandId);
    if (meta === null) return null;
    const live = this.live.get(commandId);
    if (live !== undefined) {
      this.terminate(live, "stopped");
      await live.done;
    }
    const final = this.readMeta(commandId) ?? meta;
    return { ...statusOf(final), commandId };
  }

  list(botId: string): DesktopBackgroundListItem[] {
    this.cleanup();
    return this.allMeta()
      .filter((meta) => meta.botId === botId && this.withinRetention(meta))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map((meta) => ({
        ...statusOf(meta),
        commandId: meta.commandId,
        command: meta.command,
        cwd: meta.cwd,
        startedAt: meta.startedAt,
        endedAt: meta.endedAt,
      }));
  }

  async stopAll(reason: Parameters<BackgroundPort["stopAll"]>[0]): Promise<void> {
    const all = [...this.live.values()];
    for (const live of all) this.terminate(live, reason);
    await Promise.all(all.map((live) => live.done));
  }

  running(): BackgroundRunning[] {
    return [...this.live.values()].map(({ meta }) => ({
      commandId: meta.commandId,
      botId: meta.botId,
      summary: meta.summary,
      startedAt: meta.startedAt,
      pgid: meta.pgid,
      marker: join(this.options.dir, meta.commandId, MARKER),
    }));
  }

  undelivered(): BackgroundFinished[] {
    return this.allMeta()
      .filter((meta) => meta.state !== "running" && !meta.delivered && meta.endedAt !== null)
      .map(finishedOf);
  }

  markDelivered(commandId: string): void {
    const meta = this.readMeta(commandId);
    if (meta === null || meta.delivered) return;
    meta.delivered = true;
    this.writeMeta(meta);
  }

  onFinished(listener: (finished: BackgroundFinished) => void): void {
    this.finishedListener = listener;
  }

  onRunningChange(listener: (running: readonly BackgroundRunning[]) => void): void {
    this.runningListener = listener;
    listener(this.running());
  }

  /** 整组 SIGTERM，宽限后 SIGKILL（规格 §5.4）；回收原因先落盘，崩溃后补记终态时照它记。 */
  private terminate(live: Live, reason: DesktopBackgroundKilledReason): void {
    if (live.exited || live.meta.state !== "running" || live.meta.pendingKill !== null) return;
    live.meta.pendingKill = reason;
    this.writeMeta(live.meta);
    groupKill(live.meta.pgid, "SIGTERM");
    live.killTimer = setTimeout(
      () => groupKill(live.meta.pgid, "SIGKILL"),
      this.options.killGraceMs ?? 5_000,
    );
  }

  /** 顶层进程退出：组里剩下的整组回收、扫标记文件杀逃逸进程，记终态并通知。 */
  private async settle(live: Live, exitCode: number): Promise<void> {
    if (live.maxTimer !== null) clearInterval(live.maxTimer);
    if (live.killTimer !== null) clearTimeout(live.killTimer);
    groupKill(live.meta.pgid, "SIGTERM");
    await delay(100);
    groupKill(live.meta.pgid, "SIGKILL");
    // 排空管道里的最后一点输出。
    await delay(50);
    live.log.close();
    const leftover = await this.killMarker(live.meta.commandId);
    const meta = live.meta;
    const killedReason = meta.pendingKill;
    meta.state = killedReason === null ? "exited" : "killed";
    meta.killedReason = killedReason;
    meta.exitCode = killedReason === null ? exitCode : null;
    meta.endedAt = new Date(this.now()).toISOString();
    meta.leftoverProcesses = leftover;
    this.writeMeta(meta);
    this.live.delete(meta.commandId);
    this.emitRunning();
    const finished = finishedOf(meta);
    this.finishedListener?.(finished);
  }

  /** `sigla-procs kill <dev:ino>`：还开着这条命令标记文件的进程一律 SIGKILL，回杀掉的条数。 */
  private async killMarker(commandId: string): Promise<number> {
    const markerPath = join(this.options.dir, commandId, MARKER);
    if (!existsSync(markerPath)) return 0;
    const stat = statSync(markerPath);
    const marker = `${String(stat.dev)}:${String(stat.ino)}`;
    return new Promise<number>((resolve) => {
      execFile(
        this.options.procsPath,
        ["kill", marker],
        { env: { ...this.options.env }, timeout: SCAN_TIMEOUT_MS },
        (error, stdout) => {
          if (error !== null) return resolve(0);
          try {
            const value = JSON.parse(stdout.trim()) as { killed?: unknown };
            resolve(
              Number.isSafeInteger(value.killed) && (value.killed as number) >= 0
                ? (value.killed as number)
                : 0,
            );
          } catch {
            resolve(0);
          }
        },
      );
    });
  }

  /** 结束 24 h 后且已交给 DO 的删掉；一直没交出去的最多留 7 天。 */
  private cleanup(): void {
    const now = this.now();
    for (const meta of this.allMeta()) {
      if (meta.state === "running" || meta.endedAt === null) continue;
      const age = now - Date.parse(meta.endedAt);
      if ((meta.delivered && age > DESKTOP_BACKGROUND_RETENTION_MS) || age > UNDELIVERED_MAX_MS)
        rmSync(join(this.options.dir, meta.commandId), { recursive: true, force: true });
    }
  }

  private ownedMeta(botId: string, commandId: string): Meta | null {
    const meta = this.readMeta(commandId);
    if (meta === null || meta.botId !== botId) return null;
    // 过了保留期（还没清到 / 等着补交）同样看不到。
    return this.withinRetention(meta) ? meta : null;
  }

  /** 在跑，或结束不到 24 h。 */
  private withinRetention(meta: Meta): boolean {
    return (
      meta.endedAt === null ||
      this.now() - Date.parse(meta.endedAt) <= DESKTOP_BACKGROUND_RETENTION_MS
    );
  }

  private readMeta(commandId: string): Meta | null {
    const live = this.live.get(commandId);
    if (live !== undefined) return live.meta;
    if (!/^[0-9a-f-]{36}$/.test(commandId)) return null;
    try {
      const value = JSON.parse(
        readFileSync(join(this.options.dir, commandId, META), "utf8"),
      ) as Meta;
      return value.v === 1 && value.commandId === commandId ? value : null;
    } catch {
      return null;
    }
  }

  private allMeta(): Meta[] {
    let names: string[];
    try {
      names = readdirSync(this.options.dir);
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      const meta = this.readMeta(name);
      return meta === null ? [] : [meta];
    });
  }

  /** 原子写（临时文件 + rename）：崩溃时不留半截 JSON。 */
  private writeMeta(meta: Meta): void {
    const path = join(this.options.dir, meta.commandId, META);
    const temp = `${path}.tmp`;
    writeFileSync(temp, JSON.stringify(meta), { mode: 0o600 });
    renameSync(temp, path);
  }

  private emitRunning(): void {
    this.runningListener?.(this.running());
  }
}

function statusOf(meta: Meta): DesktopBackgroundStatus {
  return { state: meta.state, exitCode: meta.exitCode, killedReason: meta.killedReason };
}

function finishedOf(meta: Meta): BackgroundFinished {
  return {
    commandId: meta.commandId,
    state: meta.state === "killed" ? "killed" : "exited",
    exitCode: meta.exitCode,
    killedReason: meta.killedReason,
    endedAt: meta.endedAt ?? new Date().toISOString(),
    botId: meta.botId,
    summary: meta.summary,
    startedAt: meta.startedAt,
  };
}

function groupKill(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // 组已经空了。
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function signalNumber(signal: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGQUIT: 3,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return numbers[signal] ?? 1;
}
