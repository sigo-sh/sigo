import type {
  ComputerFileExportRequest,
  ComputerFileExportResult,
  ComputerFileReadRequest,
  ComputerFileReadResult,
  ComputerFileSink,
  ComputerFileStat,
  ComputerFileTextResult,
  ComputerMachine,
  ComputerMachineExecRequest,
  ComputerMachineExecResult,
  ComputerMachineStartOptions,
} from "../application/computer/computerMachine";
import type { ComputerWorkspaceBackup } from "../domain/calculators/computer/computerStandby";
import type { ComputerStartEnv } from "../domain/calculators/computer/computerStartEnv";
import { COMPUTER_IMAGE } from "../domain/tools/computer/computerImage";
import {
  ComputerBridgeDeleteSnapshotRequestSchema,
  ComputerBridgeExecRequestSchema,
  ComputerBridgeExportFileRequestSchema,
  ComputerBridgeKeepAliveRequestSchema,
  ComputerBridgeKillRunRequestSchema,
  ComputerBridgePruneLogsRequestSchema,
  ComputerBridgeReadPageRequestSchema,
  ComputerBridgeReadTextRequestSchema,
  ComputerBridgeStartRequestSchema,
  ComputerBridgeWriteFileBytesRequestSchema,
  ComputerBridgeWriteFileRequestSchema,
  ComputerWorkspaceBackupSchema,
  type ComputerBridgeExecResponse,
  type ComputerBridgeExportFileResponse,
} from "../infrastructure/computer/computerMachineBridge";

// `ComputerMachine` 的内存替身（SIGLA-2191「新接缝」）：假文件系统、按命令脚本化的结果与输出、可注入起机失败 / 起机延迟（测上限与
// 并发起机合并）、snapshot 过期 / 镜像变更 / 中途中断（SIGLA-2199）。命令不真跑：脚本里没登记的命令按一个极小的解释器回（`echo` /
// `pwd` / `exit N` / `true` / `touch <path>` / `test -e <path>`），其余回 exit 0、无输出。`durationMs` 是脚本声明的「它要跑多久」：
// 超过 `timeoutMs` 即按超时回，输出只给 `outputBeforeTimeout`。
// 假文件系统分两块：`/workspace` 下（R2 备份 / 恢复的范围）与其余 rootfs（只有 snapshot 带得回来，「装过的包」）。实例停掉即清空。
// 两种用法：contexts/bot 单测直接 new；apps/bot 集成测经 miniflare service binding 接 `handleFakeComputerRequest`（workerd 里的
// `BridgeComputerMachine` 走 HTTP 过来），测试再经同一 binding 的 `/control` 脚本化与读回。

export interface FakeCommandScript {
  readonly output?: string;
  readonly exitCode?: number;
  /** 命令声明的运行时长（模拟，不真等）。 */
  readonly durationMs?: number;
  /** 超时时已产生的输出（缺省 = `output`）。 */
  readonly outputBeforeTimeout?: string;
  /** 跑到一半平台停了实例（先吐 `output`，再断）。 */
  readonly interrupts?: boolean;
  /**
   * 运行时一直挂着，直到这条 Run 被回收（`killRun`，ADR-0254 §5）才结束：测 Run 取消杀进程 / 两 Run 互不影响。
   * 超时判定优先级低于它（用例可把 `timeoutMs` 调大）。
   */
  readonly waitForKill?: boolean;
  /**
   * 运行时一直挂着，直到测试经 `POST /control/<owner>/release` 放行才以 `exitCode`（缺省 0）结束：测 exec 进行中的连接代理调用
   *（SIGLA-2407，脚本拿着 `SIGLA_EXEC_ID` 在命令跑着时调代理）。
   */
  readonly waitForRelease?: boolean;
}

export interface FakeComputerScript {
  /** 起机延迟（真等，毫秒）。 */
  readonly bootDelayMs?: number;
  /** 干净镜像起机时预先放好的文件（路径 → 内容）；含 `\u0000` 的按二进制回。SIGLA-2200。 */
  readonly fileContents?: Readonly<Record<string, string>>;
  /** 工作区占用的假读数（字节）；缺省 = 假文件内容之和。用来测 `disk_full` 而不真填 5 GB。 */
  readonly workspaceUsedBytes?: number;
  /** 已有的完整日志路径（最旧在前）：测轮转（只留 100 份）。 */
  readonly logs?: readonly string[];
  /** 起机失败（CF 起机失败 / 容量不足）。 */
  readonly bootFails?: boolean;
  /** 按命令全文匹配的结果。 */
  readonly commands?: Readonly<Record<string, FakeCommandScript>>;
  /** 当前部署的镜像版本（缺省 = `COMPUTER_IMAGE.version`）；中途改它 = 发了新镜像。 */
  readonly imageVersion?: string;
  /** 平台那边 snapshot 已过期 / 被删：从 snapshot 起机即失败。 */
  readonly snapshotExpired?: boolean;
}

export interface FakeExecRecord {
  readonly command: string;
  readonly cwd: string;
  readonly runId: string;
  /** 注入的 `SIGLA_EXEC_ID`（连接代理用，SIGLA-2407）。 */
  readonly execId: string;
  readonly logPath: string;
  readonly timeoutMs: number;
}

export interface FakeComputerState {
  /** 实际起机次数（已在跑时再调 start 不算）。 */
  readonly boots: number;
  readonly running: boolean;
  /** 每次实际起机的来源：snapshot id，或 null = 干净镜像。 */
  readonly startedFrom: readonly (string | null)[];
  /** 最近一次起机 / 续命设的空闲存活时长（毫秒）。 */
  readonly keepAliveMs: number | null;
  /** 运行中续命次数（alarm 每跳一次）。 */
  readonly keepAlives: number;
  /** 最近一次起机拿到的启动参数（没起过机为 null）。 */
  readonly startEnv: ComputerStartEnv | null;
  readonly execs: readonly FakeExecRecord[];
  /** 假文件系统里存在的目录（exec 的 cwd 不存在即建）。 */
  readonly directories: readonly string[];
  /** 假文件系统里的文件（`touch` 建）。 */
  readonly files: readonly string[];
  /** 镜像仓库里还在的 snapshot / R2 里还在的备份（删旧之后只剩最新一份）。 */
  readonly snapshots: readonly string[];
  readonly backups: readonly string[];
  /** 假文件系统里的完整日志（最旧在前，轮转后 ≤ 100）。 */
  readonly logs: readonly string[];
  /** 停实例次数（入待机）。 */
  readonly stops: number;
  /** 工作区恢复次数（重建路径）。 */
  readonly restores: number;
  /** 收到过的 `killRun`（按调用顺序）：Run 结束 / 取消时由 `BotComputer` 调。 */
  readonly killedRuns: readonly string[];
  /** 还挂着的执行（`waitForKill`，按 Run）：被杀的会从这里移走。 */
  readonly pendingRuns: readonly string[];
}

interface FakeDisk {
  readonly directories: ReadonlySet<string>;
  readonly files: ReadonlyMap<string, string>;
}

const WORKSPACE = "/workspace";
const inWorkspace = (path: string) => path === WORKSPACE || path.startsWith(`${WORKSPACE}/`);
const cleanDisk = (): FakeDisk => ({ directories: new Set([WORKSPACE]), files: new Map() });
const workspaceOf = (disk: FakeDisk): FakeDisk => ({
  directories: new Set([...disk.directories].filter(inWorkspace)),
  files: new Map([...disk.files].filter(([path]) => inWorkspace(path))),
});
const bytesOf = (text: string): number => new TextEncoder().encode(text).length;
/** 行数口径同 `countLines`：末行无换行也算一行，空文本 = 0。 */
function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export class FakeComputerMachine implements ComputerMachine {
  script: FakeComputerScript = {};
  private isRunning = false;
  private boots = 0;
  private stops = 0;
  private restores = 0;
  private keepAliveMs: number | null = null;
  private keepAlives = 0;
  private readonly startedFrom: (string | null)[] = [];
  private startEnv: ComputerStartEnv | null = null;
  private readonly execs: FakeExecRecord[] = [];
  private directories = new Set<string>([WORKSPACE]);
  private files = new Map<string, string>();
  private logs: string[] = [];
  private readonly snapshots = new Map<string, FakeDisk>();
  private readonly backups = new Map<string, FakeDisk>();
  private readonly killedRuns: string[] = [];
  /** 还挂着的执行（按 Run）：`waitForKill` 的命令在这里等被杀。 */
  private readonly pending = new Map<
    string,
    { readonly runId: string; readonly finish: () => void }
  >();
  private sequence = 0;
  /** `waitForRelease` 挂着的执行：`release` 一次放行全部。 */
  private held: (() => void)[] = [];

  /** 放行全部 `waitForRelease` 的执行（集成测经 `/control/<owner>/release`）。 */
  release(): void {
    const held = this.held;
    this.held = [];
    for (const finish of held) finish();
  }

  running(): Promise<boolean> {
    return Promise.resolve(this.isRunning);
  }

  imageVersion(): Promise<string> {
    return Promise.resolve(this.script.imageVersion ?? COMPUTER_IMAGE.version);
  }

  /** 替身不合并并发起机：每次没在跑时的 start 都算一次起机，合并是 `ComputerLifecycle` 的职责（用例据此断言）。 */
  async start(env: ComputerStartEnv, options: ComputerMachineStartOptions): Promise<void> {
    if (this.isRunning) return;
    this.boots += 1;
    this.startEnv = env;
    this.keepAliveMs = options.keepAliveMs;
    // 同真容器：start 之后立刻报在跑（就绪探针 / 出网拦截 / CA 还在做），起机失败再落回没在跑。
    this.isRunning = true;
    const delay = this.script.bootDelayMs ?? 0;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (this.script.bootFails === true) {
      this.isRunning = false;
      throw new Error("fake computer: boot failed");
    }
    const snapshotId = options.snapshotId;
    let disk = cleanDisk();
    if (snapshotId !== undefined) {
      const saved = this.snapshots.get(snapshotId);
      if (saved === undefined || this.script.snapshotExpired === true) {
        this.isRunning = false;
        throw new Error("fake computer: snapshot not available");
      }
      disk = saved;
    }
    this.load(disk);
    // 干净镜像起机才铺预置文件（从 snapshot 恢复就是当时那份现场）。
    if (snapshotId === undefined) {
      for (const [path, content] of Object.entries(this.script.fileContents ?? {})) {
        this.mkdirs(path);
        this.files.set(path, content);
      }
      this.logs = [...(this.script.logs ?? [])];
    }
    this.startedFrom.push(snapshotId ?? null);
    this.isRunning = true;
  }

  keepAlive(keepAliveMs: number): Promise<void> {
    if (this.isRunning) {
      this.keepAlives += 1;
      this.keepAliveMs = keepAliveMs;
    }
    return Promise.resolve();
  }

  exec(request: ComputerMachineExecRequest): Promise<ComputerMachineExecResult> {
    if (!this.isRunning) return Promise.reject(new Error("fake computer: not running"));
    this.execs.push({
      command: request.command,
      cwd: request.cwd,
      runId: request.runId,
      execId: request.execId,
      logPath: request.logPath,
      timeoutMs: request.timeoutMs,
    });
    this.directories.add(request.cwd);
    if (!this.logs.includes(request.logPath)) this.logs.push(request.logPath);
    const scripted = this.script.commands?.[request.command] ?? this.interpret(request);
    if (scripted.interrupts === true) {
      if (scripted.output !== undefined && scripted.output !== "")
        request.onOutput(scripted.output);
      void this.stop();
      return Promise.reject(new Error("fake computer: instance stopped"));
    }
    if (scripted.waitForKill === true) {
      if (scripted.output !== undefined && scripted.output !== "")
        request.onOutput(scripted.output);
      return new Promise((resolve) => {
        const execId = `${request.runId}:${String((this.sequence += 1))}`;
        this.pending.set(execId, {
          runId: request.runId,
          // 真容器被杀后 exec 回 137（128 + SIGKILL）：与生产一致，读模型 / 卡片才能按同一形状断言。
          finish: () => resolve({ exitCode: 137, timedOut: false }),
        });
      });
    }
    if (scripted.waitForRelease === true) {
      return new Promise((resolve) => {
        this.held.push(() => {
          if (scripted.output !== undefined && scripted.output !== "") {
            request.onOutput(scripted.output);
          }
          resolve({ exitCode: scripted.exitCode ?? 0, timedOut: false });
        });
      });
    }
    if ((scripted.durationMs ?? 0) > request.timeoutMs) {
      const partial = scripted.outputBeforeTimeout ?? scripted.output ?? "";
      if (partial !== "") request.onOutput(partial);
      return Promise.resolve({ exitCode: null, timedOut: true });
    }
    if (scripted.output !== undefined && scripted.output !== "") request.onOutput(scripted.output);
    return Promise.resolve({ exitCode: scripted.exitCode ?? 0, timedOut: false });
  }

  /**
   * 杀一条 Run 的进程（ADR-0254 §5）：替身里就是结束它还挂着的执行；别的 Run 的挂起不动。记录每次调用。
   */
  killRun(runId: string): Promise<void> {
    this.killedRuns.push(runId);
    for (const [id, pending] of [...this.pending.entries()]) {
      if (pending.runId !== runId) continue;
      pending.finish();
      this.pending.delete(id);
    }
    return Promise.resolve();
  }

  backupWorkspace(): Promise<ComputerWorkspaceBackup> {
    if (!this.isRunning) return Promise.reject(new Error("fake computer: not running"));
    const id = this.nextId("backup");
    this.backups.set(id, workspaceOf(this.disk()));
    return Promise.resolve({ id, record: { id, dir: WORKSPACE } });
  }

  restoreWorkspace(backup: ComputerWorkspaceBackup): Promise<void> {
    const saved = this.backups.get(backup.id);
    if (!this.isRunning || saved === undefined) {
      return Promise.reject(new Error("fake computer: backup not available"));
    }
    const disk = this.disk();
    this.load({
      directories: new Set([
        ...[...disk.directories].filter((path) => !inWorkspace(path)),
        ...saved.directories,
      ]),
      files: new Map([...[...disk.files].filter(([path]) => !inWorkspace(path)), ...saved.files]),
    });
    this.restores += 1;
    return Promise.resolve();
  }

  snapshot(): Promise<{ readonly id: string }> {
    if (!this.isRunning) return Promise.reject(new Error("fake computer: not running"));
    const id = this.nextId("snapshot");
    this.snapshots.set(id, this.disk());
    return Promise.resolve({ id });
  }

  /** 入待机停实例，或平台意外停实例（集成测经 `/control/<owner>/stop`）：磁盘随实例消失。 */
  stop(): Promise<void> {
    if (this.isRunning) this.stops += 1;
    this.isRunning = false;
    for (const pending of this.pending.values()) pending.finish();
    this.pending.clear();
    this.load(cleanDisk());
    return Promise.resolve();
  }

  deleteWorkspaceBackup(backup: ComputerWorkspaceBackup): Promise<void> {
    this.backups.delete(backup.id);
    return Promise.resolve();
  }

  deleteSnapshot(snapshotId: string): Promise<void> {
    this.snapshots.delete(snapshotId);
    return Promise.resolve();
  }

  state(): FakeComputerState {
    return {
      boots: this.boots,
      running: this.isRunning,
      startedFrom: [...this.startedFrom],
      keepAliveMs: this.keepAliveMs,
      keepAlives: this.keepAlives,
      startEnv: this.startEnv,
      execs: [...this.execs],
      directories: [...this.directories].sort(),
      files: [...this.files.keys()].sort(),
      logs: [...this.logs],
      snapshots: [...this.snapshots.keys()],
      backups: [...this.backups.keys()],
      stops: this.stops,
      restores: this.restores,
      killedRuns: [...this.killedRuns],
      pendingRuns: [...this.pending.values()].map((pending) => pending.runId),
    };
  }

  private disk(): FakeDisk {
    return { directories: new Set(this.directories), files: new Map(this.files) };
  }

  private load(disk: FakeDisk): void {
    this.directories = new Set(disk.directories);
    this.files = new Map(disk.files);
  }

  private mkdirs(path: string): void {
    const segments = path.split("/").slice(1, -1);
    let current = "";
    for (const segment of segments) {
      current += `/${segment}`;
      this.directories.add(current);
    }
  }

  /** 假文件系统上的文件 IO（SIGLA-2200）：内容存在内存里，二进制用 `\u0000` 判定。 */
  statFile(path: string): Promise<ComputerFileStat> {
    const content = this.files.get(path);
    if (content !== undefined) {
      return Promise.resolve({ exists: true, isDirectory: false, sizeBytes: bytesOf(content) });
    }
    return Promise.resolve({
      exists: this.directories.has(path),
      isDirectory: this.directories.has(path),
      sizeBytes: 0,
    });
  }

  workspaceUsageBytes(): Promise<number> {
    const used =
      this.script.workspaceUsedBytes ??
      [...this.files.values()].reduce((sum, content) => sum + bytesOf(content), 0);
    return Promise.resolve(used);
  }

  readFilePage(request: ComputerFileReadRequest): Promise<ComputerFileReadResult> {
    const content = this.files.get(request.path);
    if (content === undefined) {
      return Promise.resolve(
        this.directories.has(request.path) ? { kind: "directory" } : { kind: "missing" },
      );
    }
    const sizeBytes = bytesOf(content);
    if (content.includes("\u0000")) {
      return Promise.resolve({ kind: "binary", sizeBytes, mime: "application/octet-stream" });
    }
    const all = linesOf(content);
    const from = Math.max(0, request.offsetLine - 1);
    const lines: string[] = [];
    let used = 0;
    for (const line of all.slice(from, from + request.limitLines)) {
      const width = bytesOf(line) + 1;
      if (lines.length > 0 && used + width > request.maxBytes) break;
      lines.push(line);
      used += width;
    }
    return Promise.resolve({
      kind: "text",
      lines,
      totalLines: all.length,
      sizeBytes,
      more: from + lines.length < all.length,
    });
  }

  readFileText(path: string, maxBytes: number): Promise<ComputerFileTextResult> {
    const content = this.files.get(path);
    if (content === undefined) {
      return Promise.resolve(
        this.directories.has(path) ? { kind: "directory" } : { kind: "missing" },
      );
    }
    const sizeBytes = bytesOf(content);
    if (content.includes("\u0000")) {
      return Promise.resolve({ kind: "binary", sizeBytes, mime: "application/octet-stream" });
    }
    if (sizeBytes > maxBytes) return Promise.resolve({ kind: "too_large", sizeBytes });
    return Promise.resolve({ kind: "text", content, sizeBytes });
  }

  writeFile(request: { readonly path: string; readonly content: string }): Promise<{
    readonly sizeBytes: number;
  }> {
    if (!this.isRunning) return Promise.reject(new Error("fake computer: not running"));
    this.mkdirs(request.path);
    this.files.set(request.path, request.content);
    return Promise.resolve({ sizeBytes: bytesOf(request.content) });
  }

  /** 上传字节（SIGLA-2204）：假文件系统用字符串存，测试文件都是 UTF-8 文本。 */
  async writeFileBytes(request: {
    readonly path: string;
    readonly content: ReadableStream<Uint8Array>;
    readonly sizeBytes: number;
  }): Promise<{ readonly sizeBytes: number }> {
    if (!this.isRunning) throw new Error("fake computer: not running");
    const bytes = new Uint8Array(await new Response(request.content).arrayBuffer());
    if (bytes.length !== request.sizeBytes) throw new Error("fake computer: size mismatch");
    this.mkdirs(request.path);
    this.files.set(request.path, new TextDecoder().decode(bytes));
    return { sizeBytes: request.sizeBytes };
  }

  pruneLogs(keep: number): Promise<void> {
    this.logs = this.logs.slice(-keep);
    return Promise.resolve();
  }

  /** 产物导出（SIGLA-2203）：假文件系统的内容进内存；svg 按「PNG + 原内容」造一份假的栅格化结果。 */
  async exportFile(
    request: ComputerFileExportRequest,
    sink: ComputerFileSink,
  ): Promise<ComputerFileExportResult> {
    if (!this.isRunning) throw new Error("fake computer: not running");
    const content = this.files.get(request.path);
    if (content === undefined) {
      return this.directories.has(request.path) ? { kind: "directory" } : { kind: "missing" };
    }
    const bytes = new TextEncoder().encode(
      request.rasterizeToPng ? `PNG\u0000${content}` : content,
    );
    if (bytes.length > request.maxBytes) {
      return { kind: "too_large", sizeBytes: bytes.length };
    }
    await sink(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      bytes.length,
    );
    return { kind: "exported", sizeBytes: bytes.length };
  }

  private nextId(kind: string): string {
    this.sequence += 1;
    return `${kind}-${String(this.sequence)}`;
  }

  /** 没登记的命令：极小解释器，够写冒烟用例。 */
  private interpret(request: ComputerMachineExecRequest): FakeCommandScript {
    const command = request.command.trim();
    const exit = /^exit\s+(\d{1,3})$/.exec(command);
    if (exit !== null) return { exitCode: Number.parseInt(exit[1] ?? "0", 10) };
    if (command === "pwd") return { output: `${request.cwd}\n` };
    const echo = /^echo\s+(.*)$/s.exec(command);
    if (echo !== null) return { output: `${(echo[1] ?? "").replace(/^(["'])(.*)\1$/s, "$2")}\n` };
    const touch = /^touch\s+(\S+)$/.exec(command);
    if (touch !== null) {
      this.files.set(absolute(touch[1] ?? "", request.cwd), "");
      return {};
    }
    const exists = /^test\s+-e\s+(\S+)$/.exec(command);
    if (exists !== null) {
      return { exitCode: this.files.has(absolute(exists[1] ?? "", request.cwd)) ? 0 : 1 };
    }
    return {};
  }
}

function absolute(path: string, cwd: string): string {
  return path.startsWith("/") ? path : `${cwd}/${path}`;
}

/** 桥上的 base64（替身文件很小，整块编码够用）。 */
function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 按所有者 id 分开的一组替身（apps/bot 集成测：每个所有者 DO 一台）。 */
export class FakeComputerMachines {
  private readonly machines = new Map<string, FakeComputerMachine>();

  machine(ownerId: string): FakeComputerMachine {
    let machine = this.machines.get(ownerId);
    if (machine === undefined) {
      machine = new FakeComputerMachine();
      this.machines.set(ownerId, machine);
    }
    return machine;
  }

  /**
   * miniflare service binding 的处理器：
   * - `POST /machines/<owner>/<op>`：`BridgeComputerMachine` 的端口调用（op 见 `ComputerBridgeOp`）；机器不可用回 409，起机失败回 503；
   * - `PUT /control/<owner>`（body = `FakeComputerScript`）：换脚本并清空该所有者的机器（重新从「没有电脑」开始）；
   * - `PATCH /control/<owner>`（body = `FakeComputerScript` 的部分键）：只改脚本、不动机器（如换镜像版本、让 snapshot 过期）；
   * - `GET /control/<owner>`：读回 `FakeComputerState`；`POST /control/<owner>/stop`：模拟平台停实例。
   */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const [, kind, rawOwner, op] = url.pathname.split("/");
    const ownerId = decodeURIComponent(rawOwner ?? "");
    if (ownerId === "") return new Response("missing owner", { status: 400 });
    if (kind === "control") return this.control(request, ownerId, op);
    if (kind !== "machines" || op === undefined) return new Response("not found", { status: 404 });
    return this.operate(this.machine(ownerId), op, request);
  }

  private async operate(
    machine: FakeComputerMachine,
    op: string,
    request: Request,
  ): Promise<Response> {
    const empty = () => new Response(null, { status: 204 });
    try {
      switch (op) {
        case "running":
          return Response.json({ running: await machine.running() });
        case "image-version":
          return Response.json({ imageVersion: await machine.imageVersion() });
        case "start": {
          const { env, snapshotId, keepAliveMs } = ComputerBridgeStartRequestSchema.parse(
            await request.json(),
          );
          try {
            await machine.start(env, {
              keepAliveMs,
              ...(snapshotId === undefined ? {} : { snapshotId }),
            });
          } catch {
            return new Response("boot failed", { status: 503 });
          }
          return empty();
        }
        case "exec": {
          const body = ComputerBridgeExecRequestSchema.parse(await request.json());
          let output = "";
          const result = await machine.exec({
            ...body,
            onOutput: (chunk) => {
              output += chunk;
            },
          });
          const response: ComputerBridgeExecResponse = { ...result, output };
          return Response.json(response);
        }
        case "kill-run":
          await machine.killRun(
            ComputerBridgeKillRunRequestSchema.parse(await request.json()).runId,
          );
          return empty();
        case "stat": {
          const { path } = (await request.json()) as { path: string };
          return Response.json(await machine.statFile(path));
        }
        case "workspace-usage":
          return Response.json({ usedBytes: await machine.workspaceUsageBytes() });
        case "read-page":
          return Response.json(
            await machine.readFilePage(
              ComputerBridgeReadPageRequestSchema.parse(await request.json()),
            ),
          );
        case "read-text": {
          const { path, maxBytes } = ComputerBridgeReadTextRequestSchema.parse(
            await request.json(),
          );
          return Response.json(await machine.readFileText(path, maxBytes));
        }
        case "write-file":
          return Response.json(
            await machine.writeFile(
              ComputerBridgeWriteFileRequestSchema.parse(await request.json()),
            ),
          );
        case "write-file-bytes": {
          const { path, contentBase64, sizeBytes } =
            ComputerBridgeWriteFileBytesRequestSchema.parse(await request.json());
          const binary = atob(contentBase64);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index);
          }
          return Response.json(
            await machine.writeFileBytes({
              path,
              sizeBytes,
              content: new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(bytes);
                  controller.close();
                },
              }),
            }),
          );
        }
        case "export-file": {
          const body = ComputerBridgeExportFileRequestSchema.parse(await request.json());
          let contentBase64 = "";
          const result = await machine.exportFile(body, async (content, _sizeBytes) => {
            contentBase64 = base64Of(new Uint8Array(await new Response(content).arrayBuffer()));
          });
          if (result.kind !== "exported") return Response.json(result);
          const response: ComputerBridgeExportFileResponse = {
            kind: "exported",
            sizeBytes: result.sizeBytes,
            contentBase64,
          };
          return Response.json(response);
        }
        case "prune-logs":
          await machine.pruneLogs(
            ComputerBridgePruneLogsRequestSchema.parse(await request.json()).keep,
          );
          return empty();
        case "backup":
          return Response.json(await machine.backupWorkspace());
        case "restore":
          await machine.restoreWorkspace(ComputerWorkspaceBackupSchema.parse(await request.json()));
          return empty();
        case "snapshot":
          return Response.json(await machine.snapshot());
        case "stop":
          await machine.stop();
          return empty();
        case "keep-alive":
          await machine.keepAlive(
            ComputerBridgeKeepAliveRequestSchema.parse(await request.json()).keepAliveMs,
          );
          return empty();
        case "delete-backup":
          await machine.deleteWorkspaceBackup(
            ComputerWorkspaceBackupSchema.parse(await request.json()),
          );
          return empty();
        case "delete-snapshot":
          await machine.deleteSnapshot(
            ComputerBridgeDeleteSnapshotRequestSchema.parse(await request.json()).snapshotId,
          );
          return empty();
        default:
          return new Response("not found", { status: 404 });
      }
    } catch {
      return new Response("machine unavailable", { status: 409 });
    }
  }

  private async control(
    request: Request,
    ownerId: string,
    op: string | undefined,
  ): Promise<Response> {
    if (request.method === "PUT") {
      const machine = new FakeComputerMachine();
      machine.script = (await request.json()) as FakeComputerScript;
      this.machines.set(ownerId, machine);
      return new Response(null, { status: 204 });
    }
    if (request.method === "PATCH") {
      const machine = this.machine(ownerId);
      machine.script = { ...machine.script, ...((await request.json()) as FakeComputerScript) };
      return new Response(null, { status: 204 });
    }
    if (request.method === "POST" && op === "release") {
      this.machine(ownerId).release();
      return new Response(null, { status: 204 });
    }
    if (request.method === "POST" && op === "stop") {
      await this.machine(ownerId).stop();
      return new Response(null, { status: 204 });
    }
    return Response.json(this.machine(ownerId).state());
  }
}

/** apps/bot 的 vitest 配置用：一个进程一组替身。 */
const SHARED_FAKE_COMPUTERS = new FakeComputerMachines();

export function handleFakeComputerRequest(request: Request): Promise<Response> {
  return SHARED_FAKE_COMPUTERS.handle(request);
}
