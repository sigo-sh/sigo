import { z } from "zod";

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
} from "../../application/computer/computerMachine";
import type { ComputerWorkspaceBackup } from "../../domain/calculators/computer/computerStandby";
import {
  COMPUTER_START_ENV_KEYS,
  type ComputerStartEnv,
} from "../../domain/calculators/computer/computerStartEnv";

// `ComputerMachine` 的测试专用桥（SIGLA-2191「新接缝」）：容器进不了 vitest-pool-workers（SIGLA-2192 FINDINGS §6），workerd 里的
// `BotComputer` 经测试配置才有的 binding（`COMPUTER_MACHINE`）把端口调用转成 HTTP，落到 `@sigla/execution-target/testing` 的内存替身。
// 🔒 生产配置里没有这个 binding（`apps/bot` 的 wranglerConfig 单测守），生产只走真容器适配器。

export const ComputerBridgeStartRequestSchema = z.strictObject({
  env: z.record(z.enum(COMPUTER_START_ENV_KEYS), z.string()),
  snapshotId: z.string().optional(),
  keepAliveMs: z.int().min(0),
});

export const ComputerBridgeExecRequestSchema = z.strictObject({
  command: z.string(),
  cwd: z.string(),
  runId: z.string(),
  execId: z.string(),
  logPath: z.string(),
  timeoutMs: z.int().min(0),
});
export type ComputerBridgeExecRequest = z.infer<typeof ComputerBridgeExecRequestSchema>;

export const ComputerBridgeExecResponseSchema = z.strictObject({
  exitCode: z.int().nullable(),
  timedOut: z.boolean(),
  output: z.string(),
});
export type ComputerBridgeExecResponse = z.infer<typeof ComputerBridgeExecResponseSchema>;

export const ComputerWorkspaceBackupSchema = z.strictObject({
  id: z.string(),
  record: z.record(z.string(), z.unknown()),
});

const ComputerFileStatSchema = z.strictObject({
  exists: z.boolean(),
  isDirectory: z.boolean(),
  sizeBytes: z.int().min(0),
});
export { ComputerFileStatSchema as ComputerBridgeFileStatSchema };

export const ComputerBridgeReadPageRequestSchema = z.strictObject({
  path: z.string(),
  offsetLine: z.int().min(1),
  limitLines: z.int().min(1),
  maxBytes: z.int().min(1),
});
export type ComputerBridgeReadPageRequest = z.infer<typeof ComputerBridgeReadPageRequestSchema>;

export const ComputerBridgeReadPageResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    lines: z.array(z.string()),
    totalLines: z.int().min(0),
    sizeBytes: z.int().min(0),
    more: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("binary"),
    sizeBytes: z.int().min(0),
    mime: z.string(),
  }),
  z.strictObject({ kind: z.literal("missing") }),
  z.strictObject({ kind: z.literal("directory") }),
]);

export const ComputerBridgeReadTextRequestSchema = z.strictObject({
  path: z.string(),
  maxBytes: z.int().min(1),
});
export type ComputerBridgeReadTextRequest = z.infer<typeof ComputerBridgeReadTextRequestSchema>;

export const ComputerBridgeReadTextResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), content: z.string(), sizeBytes: z.int().min(0) }),
  z.strictObject({ kind: z.literal("binary"), sizeBytes: z.int().min(0), mime: z.string() }),
  z.strictObject({ kind: z.literal("missing") }),
  z.strictObject({ kind: z.literal("directory") }),
  z.strictObject({ kind: z.literal("too_large"), sizeBytes: z.int().min(0) }),
]);

export const ComputerBridgeWriteFileRequestSchema = z.strictObject({
  path: z.string(),
  content: z.string(),
});
export type ComputerBridgeWriteFileRequest = z.infer<typeof ComputerBridgeWriteFileRequestSchema>;

/** 用户上传（SIGLA-2204）：测试替身回 base64（集成测文件很小），落盘时解码。 */
export const ComputerBridgeWriteFileBytesRequestSchema = z.strictObject({
  path: z.string(),
  contentBase64: z.string(),
  sizeBytes: z.int().min(0),
});
export type ComputerBridgeWriteFileBytesRequest = z.infer<
  typeof ComputerBridgeWriteFileBytesRequestSchema
>;

export const ComputerBridgeExportFileRequestSchema = z.strictObject({
  path: z.string(),
  maxBytes: z.int().min(1),
  rasterizeToPng: z.boolean(),
});
export type ComputerBridgeExportFileRequest = z.infer<typeof ComputerBridgeExportFileRequestSchema>;

export const ComputerBridgeExportFileResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("exported"),
    sizeBytes: z.int().min(0),
    contentBase64: z.string(),
  }),
  z.strictObject({ kind: z.literal("missing") }),
  z.strictObject({ kind: z.literal("directory") }),
  z.strictObject({ kind: z.literal("too_large"), sizeBytes: z.int().min(0) }),
  z.strictObject({ kind: z.literal("rasterize_failed") }),
]);
export type ComputerBridgeExportFileResponse = z.infer<
  typeof ComputerBridgeExportFileResponseSchema
>;

const WriteFileResponseSchema = z.strictObject({ sizeBytes: z.int().min(0) });
const WorkspaceUsageResponseSchema = z.strictObject({ usedBytes: z.int().min(0) });
export const ComputerBridgePruneLogsRequestSchema = z.strictObject({ keep: z.int().min(0) });

const RunningResponseSchema = z.strictObject({ running: z.boolean() });
const ImageVersionResponseSchema = z.strictObject({ imageVersion: z.string() });
const SnapshotResponseSchema = z.strictObject({ id: z.string() });
const DeleteSnapshotRequestSchema = z.strictObject({ snapshotId: z.string() });
export { DeleteSnapshotRequestSchema as ComputerBridgeDeleteSnapshotRequestSchema };
export const ComputerBridgeKeepAliveRequestSchema = z.strictObject({ keepAliveMs: z.int().min(0) });
/** 杀掉一条 Run 的进程（ADR-0254 §5）：按 `exec` 打的 `SIGLA_RUN_ID` 标记认领。 */
export const ComputerBridgeKillRunRequestSchema = z.strictObject({ runId: z.string() });

export type ComputerBridgeOp =
  | "running"
  | "image-version"
  | "start"
  | "exec"
  | "kill-run"
  | "backup"
  | "restore"
  | "snapshot"
  | "stop"
  | "keep-alive"
  | "delete-backup"
  | "delete-snapshot"
  | "stat"
  | "workspace-usage"
  | "read-page"
  | "read-text"
  | "write-file"
  | "write-file-bytes"
  | "export-file"
  | "prune-logs";

/** 桥上的路径：`/machines/<ownerId>/<op>`。 */
export function computerBridgePath(ownerId: string, op: ComputerBridgeOp): string {
  return `/machines/${encodeURIComponent(ownerId)}/${op}`;
}

const BRIDGE_ORIGIN = "http://computer-machine.test";

/** `fetch` 形状的 binding（service binding 的 `Fetcher` 满足它）。 */
export interface ComputerBridgeBinding {
  fetch(request: Request): Promise<Response>;
}

export class BridgeComputerMachine implements ComputerMachine {
  private readonly binding: ComputerBridgeBinding;
  private readonly ownerId: string;

  constructor(binding: ComputerBridgeBinding, ownerId: string) {
    this.binding = binding;
    this.ownerId = ownerId;
  }

  async running(): Promise<boolean> {
    return RunningResponseSchema.parse(await this.call("running")).running;
  }

  async imageVersion(): Promise<string> {
    return ImageVersionResponseSchema.parse(await this.call("image-version")).imageVersion;
  }

  async start(env: ComputerStartEnv, options: ComputerMachineStartOptions): Promise<void> {
    await this.call("start", { env, ...options });
  }

  async exec(request: ComputerMachineExecRequest): Promise<ComputerMachineExecResult> {
    const body: ComputerBridgeExecRequest = {
      command: request.command,
      cwd: request.cwd,
      runId: request.runId,
      execId: request.execId,
      logPath: request.logPath,
      timeoutMs: request.timeoutMs,
    };
    const result = ComputerBridgeExecResponseSchema.parse(await this.call("exec", body));
    if (result.output !== "") request.onOutput(result.output);
    return { exitCode: result.exitCode, timedOut: result.timedOut };
  }

  /** 杀一条 Run 的进程（ADR-0254 §5）：桥转成 `kill-run`，替身按 runId 结束挂起的执行。 */
  async killRun(runId: string): Promise<void> {
    await this.call("kill-run", { runId });
  }

  async statFile(path: string): Promise<ComputerFileStat> {
    return ComputerFileStatSchema.parse(await this.call("stat", { path }));
  }

  async workspaceUsageBytes(): Promise<number> {
    return WorkspaceUsageResponseSchema.parse(await this.call("workspace-usage")).usedBytes;
  }

  async readFilePage(request: ComputerFileReadRequest): Promise<ComputerFileReadResult> {
    return ComputerBridgeReadPageResponseSchema.parse(await this.call("read-page", request));
  }

  async readFileText(path: string, maxBytes: number): Promise<ComputerFileTextResult> {
    const body: ComputerBridgeReadTextRequest = { path, maxBytes };
    return ComputerBridgeReadTextResponseSchema.parse(await this.call("read-text", body));
  }

  async writeFile(request: { readonly path: string; readonly content: string }): Promise<{
    readonly sizeBytes: number;
  }> {
    return WriteFileResponseSchema.parse(await this.call("write-file", request));
  }

  /** 上传字节（SIGLA-2204）：桥要 JSON，整块读成 base64；只在测试里走（生产是容器 stdin 流）。 */
  async writeFileBytes(request: {
    readonly path: string;
    readonly content: ReadableStream<Uint8Array>;
    readonly sizeBytes: number;
  }): Promise<{ readonly sizeBytes: number }> {
    const bytes = new Uint8Array(await new Response(request.content).arrayBuffer());
    if (bytes.length !== request.sizeBytes) throw new Error("computer upload size mismatch");
    return WriteFileResponseSchema.parse(
      await this.call("write-file-bytes", {
        path: request.path,
        contentBase64: bridgeBase64Of(bytes),
        sizeBytes: request.sizeBytes,
      }),
    );
  }

  async pruneLogs(keep: number): Promise<void> {
    await this.call("prune-logs", { keep });
  }

  /** 产物导出（SIGLA-2203）：替身整块回 base64（测试文件很小），这里解成字节流再交给 sink。 */
  async exportFile(
    request: ComputerFileExportRequest,
    sink: ComputerFileSink,
  ): Promise<ComputerFileExportResult> {
    const body: ComputerBridgeExportFileRequest = {
      path: request.path,
      maxBytes: request.maxBytes,
      rasterizeToPng: request.rasterizeToPng,
    };
    const response = ComputerBridgeExportFileResponseSchema.parse(
      await this.call("export-file", body),
    );
    if (response.kind !== "exported") return response;
    const binary = atob(response.contentBase64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const content = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    await sink(content, response.sizeBytes);
    return { kind: "exported", sizeBytes: response.sizeBytes };
  }

  async backupWorkspace(): Promise<ComputerWorkspaceBackup> {
    return ComputerWorkspaceBackupSchema.parse(await this.call("backup"));
  }

  async restoreWorkspace(backup: ComputerWorkspaceBackup): Promise<void> {
    await this.call("restore", backup);
  }

  async snapshot(): Promise<{ readonly id: string }> {
    return SnapshotResponseSchema.parse(await this.call("snapshot"));
  }

  async stop(): Promise<void> {
    await this.call("stop");
  }

  async keepAlive(keepAliveMs: number): Promise<void> {
    await this.call("keep-alive", { keepAliveMs });
  }

  async deleteWorkspaceBackup(backup: ComputerWorkspaceBackup): Promise<void> {
    await this.call("delete-backup", backup);
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    await this.call("delete-snapshot", { snapshotId });
  }

  /** 非 2xx 即抛（替身用 409 表示「机器不可用」，用 503 表示起机失败）；204 → null。 */
  private async call(op: ComputerBridgeOp, body?: unknown): Promise<unknown> {
    const response = await this.binding.fetch(
      new Request(BRIDGE_ORIGIN + computerBridgePath(this.ownerId, op), {
        method: "POST",
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      }),
    );
    if (!response.ok) throw new Error(`computer bridge ${op} failed: ${String(response.status)}`);
    return response.status === 204 ? null : response.json();
  }
}

/** 桥上的 base64（测试文件很小，整块编码够用）。 */
function bridgeBase64Of(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
