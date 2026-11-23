import type { RunSource } from "@sigla/agent-tooling";

import type { ComputerEnvironment } from "../../domain/calculators/computer/computerStandby";
import type { ComputerAccountContext } from "../../domain/calculators/computer/computerStartEnv";
import {
  buildExportArtifactResult,
  computerArtifactFileName,
  computerArtifactTypeOf,
  ComputerExportArtifactInputSchema,
  resolveArtifactPath,
  type ComputerExportArtifactOutcome,
  type ComputerExportArtifactResult,
} from "../../domain/tools/computer/computerArtifact";
import type { ComputerToolErrorCode } from "../../domain/tools/computer/computerErrors";
import {
  buildComputerExecResult,
  COMPUTER_EXEC_DEFAULT_TIMEOUT_SEC,
  ComputerExecInputSchema,
  computerLogPath,
  ComputerOutputBuffer,
  resolveExecCwd,
  type ComputerExecOutcome,
  type ComputerExecResult,
} from "../../domain/tools/computer/computerExec";
import {
  applyTextEdit,
  buildEditFileResult,
  buildReadFileResult,
  buildWriteFileResult,
  byteLengthOf,
  COMPUTER_EDIT_MAX_BYTES,
  COMPUTER_LOG_KEEP,
  COMPUTER_READ_DEFAULT_LINES,
  COMPUTER_READ_MAX_BYTES,
  ComputerEditFileInputSchema,
  ComputerReadFileInputSchema,
  ComputerWriteFileInputSchema,
  exceedsWorkspaceLimit,
  resolveWorkspacePath,
  type ComputerEditFileOutcome,
  type ComputerEditFileResult,
  type ComputerReadFileResult,
  type ComputerReadFileResultOutcome,
  type ComputerWriteFileOutcome,
  type ComputerWriteFileResult,
} from "../../domain/tools/computer/computerFiles";
import {
  ComputerLifecycle,
  type ComputerLifecycleDeps,
  type ComputerStatus,
} from "./ComputerLifecycle";
import type { ComputerMachine } from "./computerMachine";

// 一台云电脑的用例编排（ADR-0254 §3 / ADR-0257 §3 §4 §7），`BotComputer` DO 每实例一个：
// - 起机 / 唤醒 / 入待机 / 在用 Run 归 `ComputerLifecycle`（懒创建、挂起合并、限时、snapshot / R2 恢复顺序）；并发闸也在那里
//   （超限 → `computer_busy`，SIGLA-2205）；
// - exec：校验入参与 `cwd`，确保机器醒着，按超时跑，输出边到边截断（内存有界），结束后盖外壳、nonce 包装；本次调用触发了
//   环境重建就带 `environment`；跑完轮转完整日志（只留最近 100 份，ADR-0257 §4）；
// - 文件工具（SIGLA-2200）：read_file 分页读、write_file / edit_file 整文件写；空间判定（5 GB → `disk_full`）与替换语义在
//   domain 纯函数里，这里只做 IO 编排；
// - 机器中途不可用：实例已被平台停掉 → `computer_interrupted`（下次唤醒回到上次待机的现场，ADR-0254 §6），否则 `internal`；
// - 同一份进程输出喂两个去处（SIGLA-2197，ADR-0257 §4）：截断缓冲进模型结果，`onLiveOutput` 交给壳推给客户端（只给人看）。

export interface ComputerExecRequest {
  readonly botId: string;
  readonly runId: string;
  readonly toolCallId: string;
  /** 发起调用的 Run 来源：记进计费区间的来源集合（ADR-0255 §2，Routine 归类的原料；阶段 ① 只有 `user`）。 */
  readonly source: RunSource;
  /** 模型给的原始入参（这里再校验一次：RPC 边界不信调用方）。 */
  readonly input: unknown;
  /** 所有者的账户上下文（`BotOwner` 填），起机时经 `buildComputerStartEnv` 进容器（ADR-0256 §5）。 */
  readonly account: ComputerAccountContext;
  /**
   * 连接代理的 exec id（ADR-0300 §2，只 exec 用）：所有者 DO 在自己的 id 表里登记后传进来，作为 `SIGLA_EXEC_ID` 注入进程。没给
   *（文件工具 / 测试）就现发一个没登记的随机值——只用来认领超时逃逸的进程，代理不认。
   */
  readonly execId?: string;
}

/** 文件工具（`computer__read_file` / `write_file` / `edit_file`）的调用请求，与 exec 同形。 */
export type ComputerFileRequest = ComputerExecRequest;
export type ComputerReadFileRequest = ComputerFileRequest;
export type ComputerWriteFileRequest = ComputerFileRequest;
export type ComputerEditFileRequest = ComputerFileRequest;

/** `computer__export_artifact` 的调用请求：`maxBytes` 由所有者 DO 按 KV 读好传进来（缺省 25 MB）。 */
export interface ComputerExportArtifactRequest extends ComputerFileRequest {
  readonly maxBytes: number;
}

/** 一份待写进 R2 的产物（字节走流；`artifactId` 由用例生成，R2 键由所有者 DO 推导）。 */
export interface ComputerArtifactUpload {
  readonly artifactId: string;
  readonly fileName: string;
  readonly mime: string;
  /** 期望字节数（写完后核对，防止容器中途断掉留下半个对象）。 */
  readonly sizeBytes: number;
  readonly content: ReadableStream<Uint8Array>;
}

/** 产物字节的去向（`BotComputer` 写 R2；抛错 = 导出失败、卡不出）。 */
export type ComputerSubmitArtifact = (upload: ComputerArtifactUpload) => Promise<void>;

export type ComputerControllerDeps = Omit<ComputerLifecycleDeps, "machine" | "now"> & {
  /** 本实例的机器；null = 没配置容器（部署配置错误）→ 一律 `computer_unavailable`，不静默降级成假机器。 */
  readonly machine: ComputerLifecycleDeps["machine"] | null;
  readonly now?: () => Date;
  /** 量耗时用的单调时钟（毫秒）。 */
  readonly clock?: () => number;
  /** 产物字节写进 R2（`BotComputer` 装配，键 = `computerArtifactKey(ownerId, artifactId)`）。 */
  readonly putArtifact: ComputerSubmitArtifact;
  /**
   * 机器醒着时把 R2 里暂存的上传落进工作区（SIGLA-2204，ADR-0257 §8）：每次 `computer__*` 调用唤醒后、执行前跑一遍；
   * 上传本身不唤醒机器。失败即抛（本次调用回 `internal`，暂存留在 R2 下次再试）。
   */
  readonly flushUploads?: (machine: ComputerMachine) => Promise<void>;
};

/** 文件工具的失败结局（与 `ComputerReadFileFailedOutcome` 同形，复用给三个文件工具）。 */
interface FileFailure {
  readonly kind: "failed";
  readonly code: ComputerToolErrorCode;
  readonly message?: string;
  readonly environment?: ComputerEnvironment;
}

/** 没有连接代理时 exec 自带的 id：256 bit 随机、base64url（容器里 `grep -x` 认领进程用，只含 `[A-Za-z0-9_-]`）。 */
function newComputerExecId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export class ComputerController {
  private readonly deps: ComputerControllerDeps;
  private readonly lifecycle: ComputerLifecycle | null;

  constructor(deps: ComputerControllerDeps) {
    this.deps = deps;
    const {
      machine,
      now,
      clock: _clock,
      putArtifact: _putArtifact,
      flushUploads: _flushUploads,
      ...lifecycleDeps
    } = deps;
    this.lifecycle =
      machine === null
        ? null
        : new ComputerLifecycle({
            ...lifecycleDeps,
            machine,
            ...(now === undefined ? {} : { now: () => now().getTime() }),
          });
  }

  /** 机器此刻的状态（客户端状态行用）；没配置容器 = 没有电脑。 */
  status(): ComputerStatus | "none" {
    return this.lifecycle?.status() ?? "none";
  }

  /** 用户上传能否直接写工作区（SIGLA-2204）：起机 / 入待机保存期间不安全，调用方应改走 R2 暂存。 */
  acceptingUploads(): boolean {
    return this.lifecycle?.acceptingUploads() ?? false;
  }

  /** Run 收尾：不再算在用（入待机的前提之一）。 */
  async runEnded(runId: string): Promise<void> {
    await this.lifecycle?.runEnded(runId);
  }

  /**
   * 重置云电脑（SIGLA-2206，ADR-0254 §7）：销毁实例、删 snapshot 与 R2 工作区备份，产物保留；在跑的命令回
   * `computer_reset`。R2 上传暂存与所有者存储由壳（`BotComputer`）在调本方法之后清。
   */
  async reset(): Promise<void> {
    await this.lifecycle?.reset();
  }

  /** alarm 到点：入待机检查。 */
  async checkStandby(): Promise<void> {
    await this.lifecycle?.checkStandby();
  }

  /** 封禁生效（SIGLA-2207，ADR-0256 §7）：停实例、结清运行秒，保留文件，之后调用一律回 `computer_unavailable`。 */
  async ban(): Promise<void> {
    await this.lifecycle?.ban();
  }

  /** `onLiveOutput`：同一份进程输出的增量去向（只给人看，不进模型结果）；不需要实时流时省略。 */
  async exec(
    request: ComputerExecRequest,
    onLiveOutput?: (chunk: string) => void,
  ): Promise<ComputerExecResult> {
    const now = this.deps.now ?? (() => new Date());
    const outcome = await this.run(request, onLiveOutput);
    return buildComputerExecResult(outcome, { now: now() });
  }

  /** `computer__read_file`（ADR-0257 §4）：分页读文本、带行号；二进制只回元数据；不存在回 `path_not_found`。 */
  async readFile(request: ComputerFileRequest): Promise<ComputerReadFileResult> {
    const now = this.deps.now ?? (() => new Date());
    const parsed = ComputerReadFileInputSchema.safeParse(request.input);
    if (!parsed.success) {
      return buildReadFileResult(
        { kind: "failed", code: "invalid_input" },
        { path: "", now: now() },
      );
    }
    const path = resolveWorkspacePath(parsed.data.path, request.botId);
    if (path === null) {
      return buildReadFileResult(
        { kind: "failed", code: "invalid_input" },
        { path: parsed.data.path, now: now() },
      );
    }
    const outcome = await this.withAwakeMachine<ComputerReadFileResultOutcome>(
      request,
      async (machine, environment): Promise<ComputerReadFileResultOutcome | FileFailure> => {
        const stat = await machine.statFile(path);
        if (!stat.exists) return failed("path_not_found", environment);
        if (stat.isDirectory) {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        const page = await machine.readFilePage({
          path,
          offsetLine: parsed.data.offset ?? 1,
          limitLines: parsed.data.limit ?? COMPUTER_READ_DEFAULT_LINES,
          maxBytes: COMPUTER_READ_MAX_BYTES,
        });
        if (page.kind === "missing") return failed("path_not_found", environment);
        if (page.kind === "directory") {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        if (page.kind === "binary") {
          return {
            kind: "binary",
            path,
            sizeBytes: page.sizeBytes,
            mime: page.mime,
            ...(environment === undefined ? {} : { environment }),
          };
        }
        return {
          kind: "text",
          page: {
            firstLine: parsed.data.offset ?? 1,
            lines: page.lines,
            totalLines: page.totalLines,
            sizeBytes: page.sizeBytes,
          },
          ...(environment === undefined ? {} : { environment }),
        };
      },
    );
    return buildReadFileResult(outcome, { path, now: now() });
  }

  /** `computer__write_file`：整文件写入（自动建父目录）；会超工作区 5 GB 即 `disk_full`、一个字节都不写。 */
  async writeFile(request: ComputerFileRequest): Promise<ComputerWriteFileResult> {
    const now = this.deps.now ?? (() => new Date());
    const parsed = ComputerWriteFileInputSchema.safeParse(request.input);
    const path = parsed.success ? resolveWorkspacePath(parsed.data.path, request.botId) : null;
    if (!parsed.success || path === null) {
      return buildWriteFileResult({ kind: "failed", code: "invalid_input" }, { now: now() });
    }
    const outcome = await this.withAwakeMachine<ComputerWriteFileOutcome>(
      request,
      async (machine, environment): Promise<ComputerWriteFileOutcome | FileFailure> => {
        const stat = await machine.statFile(path);
        if (stat.isDirectory) {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        const newBytes = byteLengthOf(parsed.data.content);
        const usedBytes = await machine.workspaceUsageBytes();
        const replacedBytes = stat.exists ? stat.sizeBytes : 0;
        if (exceedsWorkspaceLimit({ usedBytes, replacedBytes, newBytes })) {
          return failed("disk_full", environment);
        }
        const written = await machine.writeFile({ path, content: parsed.data.content });
        return {
          kind: "written",
          path,
          sizeBytes: written.sizeBytes,
          // 覆盖写（设计稿 / SIGLA-2200 补验：卡上显示 Updated，不是 Created）。
          overwritten: stat.exists,
          ...(environment === undefined ? {} : { environment }),
        };
      },
    );
    return buildWriteFileResult(outcome, { now: now() });
  }

  /** `computer__edit_file`：精确替换（唯一命中或 `replaceAll`）；冲突回 `edit_conflict`、不落盘。 */
  async editFile(request: ComputerFileRequest): Promise<ComputerEditFileResult> {
    const now = this.deps.now ?? (() => new Date());
    const parsed = ComputerEditFileInputSchema.safeParse(request.input);
    const path = parsed.success ? resolveWorkspacePath(parsed.data.path, request.botId) : null;
    if (!parsed.success || path === null) {
      return buildEditFileResult({ kind: "failed", code: "invalid_input" }, { now: now() });
    }
    const outcome = await this.withAwakeMachine<ComputerEditFileOutcome>(
      request,
      async (machine, environment): Promise<ComputerEditFileOutcome | FileFailure> => {
        const stat = await machine.statFile(path);
        if (!stat.exists) return failed("path_not_found", environment);
        if (stat.isDirectory) {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        if (stat.sizeBytes > COMPUTER_EDIT_MAX_BYTES) {
          return failed(
            "invalid_input",
            environment,
            "This file is too large to edit. Change it with the exec tool instead.",
          );
        }
        const read = await machine.readFileText(path, COMPUTER_EDIT_MAX_BYTES);
        if (read.kind === "missing") return failed("path_not_found", environment);
        if (read.kind === "directory") {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        if (read.kind === "too_large") {
          return failed(
            "invalid_input",
            environment,
            "This file is too large to edit. Change it with the exec tool instead.",
          );
        }
        if (read.kind === "binary") {
          return failed(
            "invalid_input",
            environment,
            "This is a binary file. Only text files can be edited.",
          );
        }
        const edit = applyTextEdit(
          read.content,
          parsed.data.oldText,
          parsed.data.newText,
          parsed.data.replaceAll ?? false,
        );
        if (!edit.ok) return failed("edit_conflict", environment);
        const newBytes = byteLengthOf(edit.content);
        const usedBytes = await machine.workspaceUsageBytes();
        if (exceedsWorkspaceLimit({ usedBytes, replacedBytes: stat.sizeBytes, newBytes })) {
          return failed("disk_full", environment);
        }
        const written = await machine.writeFile({ path, content: edit.content });
        return {
          kind: "edited",
          path,
          sizeBytes: written.sizeBytes,
          replacements: edit.replacements,
          ...(environment === undefined ? {} : { environment }),
        };
      },
    );
    return buildEditFileResult(outcome, { now: now() });
  }

  /**
   * `computer__export_artifact`（ADR-0257 §8）：类型清单外的直接 `artifact_rejected`（不唤醒机器）；在清单里就唤醒机器、判大小，
   * 再把字节经 `ComputerMachine.exportFile` 交给 R2（svg 先栅格化为 png）。产物不依赖电脑：字节在 R2，之后待机 / 重置都能下。
   */
  async exportArtifact(
    request: ComputerExportArtifactRequest,
  ): Promise<ComputerExportArtifactResult> {
    const now = this.deps.now ?? (() => new Date());
    const parsed = ComputerExportArtifactInputSchema.safeParse(request.input);
    if (!parsed.success) {
      return buildExportArtifactResult({ kind: "failed", code: "invalid_input" }, { now: now() });
    }
    const path = resolveArtifactPath(parsed.data.path, request.botId);
    const type = path === null ? null : computerArtifactTypeOf(path);
    if (path === null || type === null) {
      return buildExportArtifactResult(
        { kind: "failed", code: path === null ? "invalid_input" : "artifact_rejected" },
        { now: now() },
      );
    }
    const fileName = computerArtifactFileName(path, type);
    const outcome = await this.withAwakeMachine<ComputerExportArtifactOutcome>(
      request,
      async (machine, environment): Promise<ComputerExportArtifactOutcome | FileFailure> => {
        const stat = await machine.statFile(path);
        if (!stat.exists) return failed("path_not_found", environment);
        if (stat.isDirectory) {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        if (stat.sizeBytes > request.maxBytes) return failed("artifact_rejected", environment);
        const artifactId = this.deps.newId();
        const exported = await machine.exportFile(
          { path, maxBytes: request.maxBytes, rasterizeToPng: type.rasterize },
          (content, sizeBytes) =>
            this.deps.putArtifact({
              artifactId,
              fileName,
              mime: type.mime,
              sizeBytes,
              content,
            }),
        );
        if (exported.kind === "missing") return failed("path_not_found", environment);
        if (exported.kind === "directory") {
          return failed("invalid_input", environment, "That path is a folder, not a file.");
        }
        if (exported.kind === "too_large") return failed("artifact_rejected", environment);
        if (exported.kind === "rasterize_failed") {
          return failed(
            "internal",
            environment,
            "This SVG could not be converted to an image. Export a PNG instead.",
          );
        }
        return {
          kind: "exported",
          artifactId,
          name: parsed.data.title ?? fileName,
          fileName,
          mime: type.mime,
          sizeBytes: exported.sizeBytes,
          preview: type.preview,
          ...(environment === undefined ? {} : { environment }),
        };
      },
    );
    return buildExportArtifactResult(outcome, { now: now() });
  }

  private async run(
    request: ComputerExecRequest,
    onLiveOutput?: (chunk: string) => void,
  ): Promise<ComputerExecOutcome> {
    const parsed = ComputerExecInputSchema.safeParse(request.input);
    if (!parsed.success) return { kind: "failed", code: "invalid_input" };
    const cwd = resolveExecCwd(parsed.data.cwd, request.botId);
    if (cwd === null) return { kind: "failed", code: "invalid_input" };
    const { lifecycle } = this;
    if (lifecycle === null || this.deps.machine === null) {
      return { kind: "failed", code: "computer_unavailable" };
    }
    const machine = this.deps.machine;
    const mark = lifecycle.mark();

    try {
      const wake = await lifecycle.begin(request.runId, request.account, request.source);
      if (!wake.ok) return { kind: "failed", code: wakeErrorCode(wake) };
      const environment = wake.environment === undefined ? {} : { environment: wake.environment };
      try {
        await this.deps.flushUploads?.(machine);
      } catch {
        return { kind: "failed", code: "internal", ...environment };
      }
      const clock = this.deps.clock ?? (() => performance.now());
      const logPath = computerLogPath(request.toolCallId);
      const buffer = new ComputerOutputBuffer();
      const startedAt = clock();
      let result;
      try {
        result = await machine.exec({
          command: parsed.data.command,
          cwd,
          runId: request.runId,
          execId: request.execId ?? newComputerExecId(),
          logPath,
          timeoutMs: (parsed.data.timeoutSec ?? COMPUTER_EXEC_DEFAULT_TIMEOUT_SEC) * 1000,
          onOutput: (chunk) => {
            buffer.push(chunk);
            onLiveOutput?.(chunk);
          },
        });
      } catch {
        // 期间被所有者重置 → `computer_reset`（实例已停，不是意外中断）；Run 不中止，照常回工具结果（ADR-0254 §7）。
        if (lifecycle.mark() !== mark) {
          return { kind: "failed", code: "computer_reset", ...environment };
        }
        const stopped = !(await machine.running().catch(() => false));
        return {
          kind: "failed",
          code: stopped ? "computer_interrupted" : "internal",
          ...environment,
        };
      } finally {
        // 完整日志只留最近 100 份（ADR-0257 §4）：轮转失败不影响这次命令的结果。
        await machine.pruneLogs(COMPUTER_LOG_KEEP).catch(() => undefined);
      }
      // 命令期间被所有者重置：实例已停，带回的输出只是到那一刻为止的片段，按 `computer_reset` 回（ADR-0254 §7）。
      if (lifecycle.mark() !== mark) {
        return { kind: "failed", code: "computer_reset", ...environment };
      }
      const durationMs = clock() - startedAt;
      const output = buffer.result(logPath);
      if (result.timedOut) return { kind: "timeout", output, durationMs, ...environment };
      if (result.exitCode === null) return { kind: "failed", code: "internal", ...environment };
      return { kind: "exited", exitCode: result.exitCode, output, durationMs, ...environment };
    } finally {
      await lifecycle.end(request.runId, mark);
    }
  }

  /**
   * 文件工具的共用前置：唤醒机器 → 跑 IO → 收尾。机器中途不可用按 exec 的口径映射（停实例 → `computer_interrupted`，否则
   * `internal`）；没有容器 = `computer_unavailable`。
   */
  private async withAwakeMachine<T extends { readonly kind: string }>(
    request: ComputerFileRequest,
    work: (machine: ComputerMachine, environment?: ComputerEnvironment) => Promise<T | FileFailure>,
  ): Promise<T | FileFailure> {
    const { lifecycle } = this;
    if (lifecycle === null || this.deps.machine === null) {
      return { kind: "failed", code: "computer_unavailable" };
    }
    const machine = this.deps.machine;
    const mark = lifecycle.mark();
    try {
      const wake = await lifecycle.begin(request.runId, request.account, request.source);
      if (!wake.ok) return { kind: "failed", code: wakeErrorCode(wake) };
      try {
        await this.deps.flushUploads?.(machine);
        return await work(machine, wake.environment);
      } catch {
        // 期间被所有者重置 → `computer_reset`（ADR-0254 §7），不是意外中断。
        if (lifecycle.mark() !== mark) {
          return { kind: "failed", code: "computer_reset" };
        }
        const stopped = !(await machine.running().catch(() => false));
        return {
          kind: "failed",
          code: stopped ? "computer_interrupted" : "internal",
          ...(wake.environment === undefined ? {} : { environment: wake.environment }),
        };
      }
    } finally {
      await lifecycle.end(request.runId, mark);
    }
  }
}

function failed(
  code: ComputerToolErrorCode,
  environment: ComputerEnvironment | undefined,
  message?: string,
): FileFailure {
  return {
    kind: "failed",
    code,
    ...(message === undefined ? {} : { message }),
    ...(environment === undefined ? {} : { environment }),
  };
}

/** 起机前的失败：并发满回 `computer_busy`（暂时性、标「稍后重试」），其余合并成 `computer_unavailable`。 */
function wakeErrorCode(wake: {
  readonly reason?: "busy";
}): Exclude<ComputerToolErrorCode, "command_timeout"> {
  return wake.reason === "busy" ? "computer_busy" : "computer_unavailable";
}
