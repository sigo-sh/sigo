import type { DirectoryBackup, DirectoryBackupRecord } from "@cloudflare/sandbox";

import {
  COMPUTER_IMAGE,
  type ComputerFileExportRequest,
  type ComputerFileExportResult,
  type ComputerFileReadRequest,
  type ComputerFileReadResult,
  type ComputerFileSink,
  type ComputerFileStat,
  type ComputerFileTextResult,
  type ComputerMachine,
  type ComputerMachineExecRequest,
  type ComputerMachineExecResult,
  type ComputerMachineStartOptions,
  type ComputerStartEnv,
  type ComputerWorkspaceBackup,
} from "@sigla/execution-target/server";

import { decodeBase64Stream } from "./base64Stream";
import type { SnapshotRegistry } from "./snapshotRegistry";

/**
 * `ComputerMachine` 的生产实现：包住 `ctx.container`（Durable Object Container API，`scheduling_policy: durable_object`），照
 * SIGLA-2192 FINDINGS §8 的配方：
 * - 起机：`start({ image | containerSnapshot, instance: "standard-1", enableInternet: false, entrypoint: tini, env })`，再 exec 一次
 *   `true` 等就绪（exec 会等启动中的容器）；`env` 只来自 `buildComputerStartEnv`（ADR-0256 §6），镜像里的 profile.d 转给每条
 *   `bash -lc`。就绪后设空闲存活时长（DO 没请求时平台约 1 分钟就停容器，SIGLA-2193 FINDINGS §7）；
 * - 出网（SIGLA-2198）：先 `DirectoryBackup.intercept()`（R2 备份走的出站，要先于 catch-all 注册，SIGLA-2193 FINDINGS §1），再注册
 *   `interceptOutboundHttps("*")` + `interceptAllOutboundHttp()` 指向出网 Worker 入口，再 exec 装 CA——证书在注册 HTTPS 拦截时才写进
 *   容器、且每次 start（含从 snapshot 恢复）都换（FINDINGS §4），所以每次起机都按这个顺序完整做一遍；
 * - 待机与恢复（SIGLA-2199）：`/workspace` 经 `@cloudflare/sandbox` 的 `DirectoryBackup` 存 R2（`COMPUTER_WORKSPACE`，前缀 =
 *   所有者 id），rootfs 经 `snapshotContainer()`；两者串行（并行备份会失败，SIGLA-2193 FINDINGS §5）。旧 snapshot 的 tag 经
 *   `SnapshotRegistry` 删（没配凭据 = 不删、抛错留痕）；
 * - exec：`bash -c <包装脚本>`，包装脚本里 `exec 2>&1` 合成一根管道（`stderr: "combined"` 突发会乱序），`bash -lc "$SIGLA_CMD"`
 *   的输出 `tee` 进完整日志、`pipefail` 保留命令退出码；命令 / cwd / 日志路径经 env 传（单个 ≤ 128 KiB，契约已限长）；
 * - 超时：适配器自己计时（容器 API 不带超时），到点 `kill -KILL -- -<pid>` 杀整个进程组，再按本次调用的 `SIGLA_EXEC_ID` 扫
 *   `/proc/*\/environ` 三遍杀逃逸进程，等流结束后带回已产生的输出。不用 `exec({ signal })`（只杀顶层进程）。
 * - Run 回收（SIGLA-2205）：`killRun(runId)` 按命令继承的 `SIGLA_RUN_ID` 扫 `/proc`，先按进程组、再逐 pid 杀三遍；别的 Run 不受影响。
 * 容器进不了 vitest-pool-workers（FINDINGS §6），本文件由 staging 冒烟覆盖。
 */

const INSTANCE = "standard-1";
const WORKSPACE = "/workspace";
const IMAGE_KEY = "base";
const ENTRYPOINT = ["/usr/bin/tini", "--", "sleep", "infinity"];

const WRAPPER = [
  "set -o pipefail",
  "exec 2>&1",
  'mkdir -p "$SIGLA_CWD" "${SIGLA_LOG%/*}" || exit 1',
  'cd "$SIGLA_CWD" || exit 1',
  'bash -lc "$SIGLA_CMD" </dev/null 2>&1 | tee "$SIGLA_LOG"',
].join("\n");

/** 注册拦截后才有证书文件（FINDINGS §4）：装进系统库，Debian 的 python3-requests / curl / git / apt 读它；Node 与 pip 读 profile.d 的变量。 */
const INSTALL_CA = [
  "set -e",
  "cp /etc/cloudflare/certs/cloudflare-containers-ca.crt /usr/local/share/ca-certificates/cloudflare-containers-ca.crt",
  "update-ca-certificates >/dev/null",
].join("\n");

/** 文件工具（SIGLA-2200）：容器里只有 `exec`，文件 IO 用一次性 Python 脚本做（镜像预装 python3），结果走 JSON。 */
const STAT_SCRIPT = [
  "import json, os",
  'p = os.environ["SIGLA_PATH"]',
  'if os.path.isdir(p): print(json.dumps({"exists": True, "isDirectory": True, "sizeBytes": 0}))',
  'elif os.path.exists(p): print(json.dumps({"exists": True, "isDirectory": False, "sizeBytes": os.path.getsize(p)}))',
  'else: print(json.dumps({"exists": False, "isDirectory": False, "sizeBytes": 0}))',
].join("\n");

const READ_PAGE_SCRIPT = [
  "import json, mimetypes, os, sys",
  'p = os.environ["SIGLA_PATH"]',
  'off = int(os.environ["SIGLA_OFFSET"])',
  'lim = int(os.environ["SIGLA_LIMIT"])',
  'budget = int(os.environ["SIGLA_MAX_BYTES"])',
  "if not os.path.exists(p): print(json.dumps({'kind': 'missing'})); sys.exit(0)",
  "if os.path.isdir(p): print(json.dumps({'kind': 'directory'})); sys.exit(0)",
  "size = os.path.getsize(p)",
  'head = open(p, "rb").read(8192)',
  'if b"\\x00" in head:',
  "    mime = mimetypes.guess_type(p)[0] or 'application/octet-stream'",
  "    print(json.dumps({'kind': 'binary', 'sizeBytes': size, 'mime': mime})); sys.exit(0)",
  "lines, used, total, stopped = [], 0, 0, False",
  'with open(p, "r", encoding="utf-8", errors="replace", newline="") as f:',
  "    for i, line in enumerate(f, 1):",
  '        line = line.rstrip("\\n").rstrip("\\r")',
  "        total = i",
  "        if i < off or stopped: continue",
  '        width = len(line.encode("utf-8")) + 1',
  "        if len(lines) >= lim or (lines and used + width > budget):",
  "            stopped = True; continue",
  "        lines.append(line); used += width",
  "more = off + len(lines) - 1 < total",
  "print(json.dumps({'kind': 'text', 'lines': lines, 'totalLines': total, 'sizeBytes': size, 'more': more}))",
].join("\n");

const READ_TEXT_SCRIPT = [
  "import json, mimetypes, os, sys",
  'p = os.environ["SIGLA_PATH"]',
  'budget = int(os.environ["SIGLA_MAX_BYTES"])',
  "if not os.path.exists(p): print(json.dumps({'kind': 'missing'})); sys.exit(0)",
  "if os.path.isdir(p): print(json.dumps({'kind': 'directory'})); sys.exit(0)",
  "size = os.path.getsize(p)",
  "if size > budget: print(json.dumps({'kind': 'too_large', 'sizeBytes': size})); sys.exit(0)",
  'data = open(p, "rb").read()',
  "try:",
  '    content = data.decode("utf-8")',
  "except UnicodeDecodeError:",
  "    content = None",
  'if content is None or b"\\x00" in data:',
  "    mime = mimetypes.guess_type(p)[0] or 'application/octet-stream'",
  "    print(json.dumps({'kind': 'binary', 'sizeBytes': size, 'mime': mime})); sys.exit(0)",
  "print(json.dumps({'kind': 'text', 'content': content, 'sizeBytes': size}))",
].join("\n");

const EXPORT_FILE_SCRIPT = [
  "import base64, os, sys",
  'p = os.environ["SIGLA_PATH"]',
  'with open(p, "rb") as f:',
  "    while True:",
  "        chunk = f.read(3145728)", // 3 MiB：3 的倍数，每块独立 base64、无 padding
  "        if not chunk: break",
  '        sys.stdout.write(base64.b64encode(chunk).decode("ascii"))',
  "        sys.stdout.flush()",
].join("\n");

const WRITE_FILE_SCRIPT = [
  "import json, os, sys",
  'p = os.environ["SIGLA_PATH"]',
  "data = sys.stdin.buffer.read()",
  "parent = os.path.dirname(p)",
  "if parent: os.makedirs(parent, exist_ok=True)",
  'with open(p, "wb") as f: f.write(data)',
  "print(json.dumps({'sizeBytes': len(data)}))",
].join("\n");

/** 上传字节（SIGLA-2204）：与 write_file 同一套写入，只是字节从 stdin 流进来。 */
const WRITE_BYTES_SCRIPT = [
  "import json, os, sys",
  'p = os.environ["SIGLA_PATH"]',
  "parent = os.path.dirname(p)",
  "if parent: os.makedirs(parent, exist_ok=True)",
  'with open(p, "wb") as f: f.write(sys.stdin.buffer.read())',
  "print(json.dumps({'sizeBytes': os.path.getsize(p)}))",
].join("\n");

/** 日志轮转：只留最近 `keep` 份（ADR-0257 §4）。没有日志目录算成功。 */
const PRUNE_LOGS_SCRIPT = [
  'dir="${SIGLA_LOG_DIR:-/workspace/.sigla/logs}"',
  'keep="${SIGLA_LOG_KEEP:-100}"',
  '[ -d "$dir" ] || exit 0',
  'ls -1t "$dir" | tail -n +"$((keep + 1))" | while IFS= read -r name; do rm -f -- "$dir/$name"; done',
].join("\n");

const KILL_GROUP = [
  'kill -KILL -- "-$1" 2>/dev/null',
  "for round in 1 2 3; do",
  "  for dir in /proc/[0-9]*; do",
  '    if tr "\\0" "\\n" < "$dir/environ" 2>/dev/null | grep -qx "SIGLA_EXEC_ID=$2"; then kill -KILL "${dir#/proc/}" 2>/dev/null; fi',
  "  done",
  "done",
  "true",
].join("\n");

/**
 * 杀一条 Run 起的全部进程（ADR-0254 §5）：`exec` 给每条命令打 `SIGLA_RUN_ID`，子进程继承；按它认领进程，先试着按进程组
 * 杀（顶层包装脚本是组头时一次带走整棵子树），再逐 pid 扫三遍收逃逸进程。不碰别的 Run 的进程。
 */
const KILL_RUN = [
  "for round in 1 2 3; do",
  "  for dir in /proc/[0-9]*; do",
  '    pid="${dir#/proc/}"',
  '    if tr "\\0" "\\n" < "$dir/environ" 2>/dev/null | grep -Fqx "SIGLA_RUN_ID=$1"; then',
  '      kill -KILL -- "-$pid" 2>/dev/null',
  '      kill -KILL "$pid" 2>/dev/null',
  "    fi",
  "  done",
  "done",
  "true",
].join("\n");

export interface ContainerComputerMachineDeps {
  readonly container: Container;
  /** 出网 Worker 入口（`ctx.exports.ComputerEgress({ props: { ownerId } })`）。 */
  readonly egress: Fetcher;
  /** 工作区备份（R2 binding 名 + 前缀已定）。 */
  readonly backups: DirectoryBackup;
  /** 镜像仓库清理器；null = 没配凭据。 */
  readonly registry: SnapshotRegistry | null;
}

export class ContainerComputerMachine implements ComputerMachine {
  private readonly container: Container;
  private readonly egress: Fetcher;
  private readonly backups: DirectoryBackup;
  private readonly registry: SnapshotRegistry | null;

  constructor(deps: ContainerComputerMachineDeps) {
    this.container = deps.container;
    this.egress = deps.egress;
    this.backups = deps.backups;
    this.registry = deps.registry;
  }

  running(): Promise<boolean> {
    return Promise.resolve(this.container.running);
  }

  imageVersion(): Promise<string> {
    return Promise.resolve(COMPUTER_IMAGE.version);
  }

  async start(env: ComputerStartEnv, options: ComputerMachineStartOptions): Promise<void> {
    const image = this.container.images[IMAGE_KEY];
    if (image === undefined) throw new Error(`computer image "${IMAGE_KEY}" is not configured`);
    if (!this.container.running) {
      const common = {
        instance: INSTANCE,
        enableInternet: false,
        entrypoint: ENTRYPOINT,
        env: { ...env },
      } as const;
      this.container.start(
        options.snapshotId === undefined
          ? { ...common, image }
          : { ...common, containerSnapshot: { id: options.snapshotId } },
      );
    }
    // exec 会等启动中的容器：第一条命令能跑完即就绪（SIGLA-2158 FINDINGS §2 的就绪口径）。
    await this.run(["true"], "computer readiness probe failed");
    await this.container.setInactivityTimeout(options.keepAliveMs);
    // R2 备份的出站拦截先于 catch-all（catch-all 会接走它之后注册的 hostname）。
    await this.backups.intercept();
    // 出网全经出网 Worker：HTTPS 用 `*`（443），HTTP 用 all（80）；hostname 规则要先于 all 注册（CF 文档）。重复注册只替换处理器。
    await this.container.interceptOutboundHttps("*", this.egress);
    await this.container.interceptAllOutboundHttp(this.egress);
    await this.run(["sh", "-c", INSTALL_CA], "computer CA install failed");
  }

  async backupWorkspace(): Promise<ComputerWorkspaceBackup> {
    const record = await this.backups.backup({ dir: WORKSPACE });
    return { id: record.id, record: { ...record } };
  }

  async restoreWorkspace(backup: ComputerWorkspaceBackup): Promise<void> {
    await this.backups.restore(backupRecordOf(backup));
  }

  async snapshot(): Promise<{ readonly id: string }> {
    const snapshot = await this.container.snapshotContainer();
    return { id: snapshot.id };
  }

  async keepAlive(keepAliveMs: number): Promise<void> {
    if (this.container.running) await this.container.setInactivityTimeout(keepAliveMs);
  }

  async stop(): Promise<void> {
    await this.container.destroy();
  }

  async deleteWorkspaceBackup(backup: ComputerWorkspaceBackup): Promise<void> {
    await this.backups.delete(backupRecordOf(backup));
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    if (this.registry === null) throw new Error("computer snapshot registry is not configured");
    await this.registry.deleteSnapshot(snapshotId);
  }

  statFile(path: string): Promise<ComputerFileStat> {
    return this.pythonJson<ComputerFileStat>(STAT_SCRIPT, { SIGLA_PATH: path });
  }

  async workspaceUsageBytes(): Promise<number> {
    const process = await this.container.exec(["du", "-sb", WORKSPACE], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(process.stdout).text();
    if ((await process.exitCode) !== 0) return 0;
    const bytes = Number.parseInt(text.trim().split(/\s+/)[0] ?? "", 10);
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  }

  readFilePage(request: ComputerFileReadRequest): Promise<ComputerFileReadResult> {
    return this.pythonJson<ComputerFileReadResult>(READ_PAGE_SCRIPT, {
      SIGLA_PATH: request.path,
      SIGLA_OFFSET: String(request.offsetLine),
      SIGLA_LIMIT: String(request.limitLines),
      SIGLA_MAX_BYTES: String(request.maxBytes),
    });
  }

  readFileText(path: string, maxBytes: number): Promise<ComputerFileTextResult> {
    return this.pythonJson<ComputerFileTextResult>(READ_TEXT_SCRIPT, {
      SIGLA_PATH: path,
      SIGLA_MAX_BYTES: String(maxBytes),
    });
  }

  writeFile(request: { readonly path: string; readonly content: string }): Promise<{
    readonly sizeBytes: number;
  }> {
    return this.pythonJson<{ readonly sizeBytes: number }>(
      WRITE_FILE_SCRIPT,
      { SIGLA_PATH: request.path },
      request.content,
    );
  }

  async writeFileBytes(request: {
    readonly path: string;
    readonly content: ReadableStream<Uint8Array>;
    readonly sizeBytes: number;
  }): Promise<{ readonly sizeBytes: number }> {
    const process = await this.container.exec(["python3", "-c", WRITE_BYTES_SCRIPT], {
      env: { HOME: "/root", SIGLA_PATH: request.path },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    if (process.stdin === null) throw new Error("computer upload produced no stdin stream");
    const output = new Response(process.stdout).text();
    const errors = new Response(process.stderr).text();
    const writer = process.stdin.getWriter();
    try {
      await request.content.pipeTo(
        new WritableStream<Uint8Array>({
          write: (chunk) => writer.write(chunk),
          close: () => writer.close(),
          abort: (reason) => writer.abort(reason),
        }),
      );
    } catch (error) {
      await writer.abort(error).catch(() => undefined);
      throw error;
    }
    const [text, stderr] = await Promise.all([output, errors]);
    const exitCode = await process.exitCode;
    if (exitCode !== 0) {
      throw new Error(`computer upload failed (${String(exitCode)}): ${stderr.trim()}`);
    }
    const written = JSON.parse(text.trim()) as { sizeBytes: number };
    // 容器中途断掉 / 流提前结束：大小不符按写入失败处理，不留半个文件。
    if (written.sizeBytes !== request.sizeBytes) {
      await this.run(["rm", "-f", request.path], "computer upload cleanup failed").catch(
        () => undefined,
      );
      throw new Error("computer upload size mismatch");
    }
    return written;
  }

  async pruneLogs(keep: number): Promise<void> {
    await this.run(["sh", "-c", PRUNE_LOGS_SCRIPT, "sh"], "computer log rotation failed", {
      SIGLA_LOG_KEEP: String(keep),
    });
  }

  /**
   * 产物导出（SIGLA-2203）：svg 先用 `rsvg-convert` 转成 png（临时文件，导出后删），再把字节按 base64 流出容器、经
   * `decodeBase64Stream` 边解边交给 sink——25 MB 文件不整块进 Worker 内存。
   */
  async exportFile(
    request: ComputerFileExportRequest,
    sink: ComputerFileSink,
  ): Promise<ComputerFileExportResult> {
    let path = request.path;
    let temporary: string | null = null;
    try {
      if (request.rasterizeToPng) {
        temporary = `/tmp/sigla-artifact-${crypto.randomUUID()}.png`;
        try {
          await this.run(
            ["rsvg-convert", "-o", temporary, path],
            "computer svg rasterization failed",
          );
        } catch {
          return { kind: "rasterize_failed" };
        }
        path = temporary;
      }
      const stat = await this.statFile(path);
      if (!stat.exists) return { kind: "missing" };
      if (stat.isDirectory) return { kind: "directory" };
      if (stat.sizeBytes > request.maxBytes)
        return { kind: "too_large", sizeBytes: stat.sizeBytes };
      const process = await this.container.exec(["python3", "-c", EXPORT_FILE_SCRIPT], {
        env: { HOME: "/root", SIGLA_PATH: path },
        stdout: "pipe",
        stderr: "pipe",
      });
      // stderr 与 stdout 同时读：只出错时才有内容，但不读会堵住管道。
      const errors =
        process.stderr === null ? Promise.resolve("") : new Response(process.stderr).text();
      if (process.stdout === null) throw new Error("computer export produced no output stream");
      try {
        await sink(
          decodeBase64Stream(process.stdout as ReadableStream<Uint8Array>),
          stat.sizeBytes,
        );
        const exitCode = await process.exitCode;
        if (exitCode !== 0) throw new Error(`computer export failed (${String(exitCode)})`);
      } finally {
        await errors.catch(() => "");
      }
      return { kind: "exported", sizeBytes: stat.sizeBytes };
    } finally {
      if (temporary !== null) {
        await this.run(["rm", "-f", temporary], "computer export cleanup failed").catch(
          () => undefined,
        );
      }
    }
  }

  private async pythonJson<T>(
    script: string,
    env: Record<string, string>,
    stdin?: string,
  ): Promise<T> {
    const process = await this.container.exec(["python3", "-c", script], {
      env: { HOME: "/root", ...env },
      ...(stdin === undefined ? {} : { stdin: "pipe" as const }),
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = new Response(process.stdout).text();
    const errors = new Response(process.stderr).text();
    if (stdin !== undefined && process.stdin !== null) {
      const writer = process.stdin.getWriter();
      await writer.write(new TextEncoder().encode(stdin));
      await writer.close();
    }
    const [text, stderr] = await Promise.all([output, errors]);
    const exitCode = await process.exitCode;
    if (exitCode !== 0) {
      throw new Error(`computer file operation failed (${String(exitCode)}): ${stderr.trim()}`);
    }
    return JSON.parse(text.trim()) as T;
  }

  private async run(cmd: string[], failure: string, env?: Record<string, string>): Promise<void> {
    const process = await this.container.exec(cmd, {
      stdout: "ignore",
      stderr: "ignore",
      ...(env === undefined ? {} : { env }),
    });
    if ((await process.exitCode) !== 0) throw new Error(failure);
  }

  /** 杀掉一条 Run 起的全部进程（ADR-0254 §5）：机器没在跑时什么都不做；失败只留痕，不影响 Run 收尾。 */
  async killRun(runId: string): Promise<void> {
    if (!this.container.running) return;
    try {
      const killer = await this.container.exec(["sh", "-c", KILL_RUN, "sh", runId], {
        stdout: "ignore",
        stderr: "ignore",
      });
      await killer.exitCode;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "computer_kill_run_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }

  async exec(request: ComputerMachineExecRequest): Promise<ComputerMachineExecResult> {
    const { execId } = request;
    const process = await this.container.exec(["bash", "-c", WRAPPER], {
      env: {
        HOME: "/root",
        SIGLA_RUN_ID: request.runId,
        SIGLA_EXEC_ID: execId,
        SIGLA_CMD: request.command,
        SIGLA_CWD: request.cwd,
        SIGLA_LOG: request.logPath,
      },
      stderr: "pipe",
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void this.killGroup(process.pid, execId);
    }, request.timeoutMs);
    try {
      await Promise.all([pipe(process.stdout, request.onOutput), drain(process.stderr)]);
      const exitCode = await process.exitCode;
      return { exitCode: timedOut ? null : exitCode, timedOut };
    } finally {
      clearTimeout(timer);
    }
  }

  private async killGroup(pid: number, execId: string): Promise<void> {
    try {
      const killer = await this.container.exec(
        ["sh", "-c", KILL_GROUP, "sh", String(pid), execId],
        {
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      await killer.exitCode;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "computer_kill_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }
}

async function pipe(
  stream: ReadableStream<Uint8Array> | null | undefined,
  onChunk: (chunk: string) => void,
): Promise<void> {
  if (stream == null) return;
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
    if (text !== "") onChunk(text);
    if (done) return;
  }
}

/** 包装脚本自己出错时才往 stderr 写（命令的 stderr 已并进 stdout），读空它避免管道堵住。 */
async function drain(stream: ReadableStream<Uint8Array> | null | undefined): Promise<void> {
  if (stream == null) return;
  const reader = stream.getReader();
  for (;;) {
    const { done } = await reader.read();
    if (done) return;
  }
}

/** 存下来的备份记录 → `DirectoryBackupRecord`（只认我们自己写进去的形状；坏了就抛，按恢复失败处理）。 */
function backupRecordOf(backup: ComputerWorkspaceBackup): DirectoryBackupRecord {
  const { record } = backup;
  if (
    typeof record["id"] !== "string" ||
    typeof record["dir"] !== "string" ||
    typeof record["size"] !== "number" ||
    typeof record["sha256"] !== "string" ||
    record["format"] !== "tar+zstd/1"
  ) {
    throw new Error("computer workspace backup record is malformed");
  }
  return {
    id: record["id"],
    dir: record["dir"],
    size: record["size"],
    sha256: record["sha256"],
    format: record["format"],
  };
}
