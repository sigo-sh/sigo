import type { ComputerWorkspaceBackup } from "../../domain/calculators/computer/computerStandby";
import type { ComputerStartEnv } from "../../domain/calculators/computer/computerStartEnv";

// `ComputerMachine` 端口（SIGLA-2191「新接缝」，ADR-0254 §2）：`BotComputer` DO 对一台云电脑的全部操作。生产实现包住
// `ctx.container`（apps/bot，照 SIGLA-2192 / 2193 FINDINGS 配方）；测试用内存替身（`@sigla/execution-target/testing` 的 `FakeComputerMachines`，
// 经 miniflare 测试专用 binding 接入）。文件工具 / destroy 随后续切片加。

export interface ComputerMachineExecRequest {
  /** 原样交给 `bash -lc`；stdin 关闭。 */
  readonly command: string;
  /** 已解析、在 `/workspace` 下的工作目录；不存在即建。 */
  readonly cwd: string;
  /** 发起这条命令的 Run（进程打标记，Run 结束 / 取消时按它回收，ADR-0254 §5）。 */
  readonly runId: string;
  /**
   * 本次调用的 exec id（ADR-0300 §2）：作为 `SIGLA_EXEC_ID` 注入进程环境，脚本经它调连接代理；超时扫逃逸进程也按它认领。由所有者 DO
   * 每次 exec 新发、exec 结束即失效，不是 Worker secret。
   */
  readonly execId: string;
  /** 完整输出同时写进这个日志文件（ADR-0257 §4）。 */
  readonly logPath: string;
  /** 命令超时（不含起机）：到点杀掉整个进程组，带回已产生的输出。 */
  readonly timeoutMs: number;
  /** 增量输出（stdout + stderr 按到达顺序合并）。 */
  readonly onOutput: (chunk: string) => void;
}

export interface ComputerMachineExecResult {
  /** 进程退出码；被杀（超时）时可能为 null。 */
  readonly exitCode: number | null;
  readonly timedOut: boolean;
}

/** `read_file` 的一页：行已切好、没有行号（行号归 domain）。 */
export interface ComputerFileReadRequest {
  readonly path: string;
  /** 第一行的行号（1-based）。 */
  readonly offsetLine: number;
  readonly limitLines: number;
  /** 单次读回的字节上限（保护 Worker 内存）；到达即停，`more` = 后面还有行。 */
  readonly maxBytes: number;
}

export type ComputerFileReadResult =
  | {
      readonly kind: "text";
      readonly lines: readonly string[];
      readonly totalLines: number;
      readonly sizeBytes: number;
      /** 文件里还有没读回的行（被 limitLines 或 maxBytes 截住）。 */
      readonly more: boolean;
    }
  | { readonly kind: "binary"; readonly sizeBytes: number; readonly mime: string }
  | { readonly kind: "missing" }
  | { readonly kind: "directory" };

export interface ComputerFileStat {
  readonly exists: boolean;
  readonly isDirectory: boolean;
  readonly sizeBytes: number;
}

/** 整文件读回（`edit_file` 用；纯文本、成功才带内容）。 */
export type ComputerFileTextResult =
  | { readonly kind: "text"; readonly content: string; readonly sizeBytes: number }
  | { readonly kind: "binary"; readonly sizeBytes: number; readonly mime: string }
  | { readonly kind: "missing" }
  | { readonly kind: "directory" }
  /** 超过调用方给的字节上限：不搬进 Worker。 */
  | { readonly kind: "too_large"; readonly sizeBytes: number };

/**
 * 导出产物（SIGLA-2203，ADR-0257 §8）：把文件字节交给 sink（生产实现是 R2 `put`）。字节走流、不整块搬进 Worker 内存
 * （单文件上限 25 MB）；`rasterizeToPng` = svg 先在容器里栅格化成 png（只用临时文件，导出后删）。
 */
export interface ComputerFileExportRequest {
  readonly path: string;
  /** 单文件字节上限（KV 可调）：超了回 `too_large`，一个字节都不写。 */
  readonly maxBytes: number;
  /** svg → png（`rsvg-convert`）。 */
  readonly rasterizeToPng: boolean;
}

export type ComputerFileExportResult =
  | { readonly kind: "exported"; readonly sizeBytes: number }
  | { readonly kind: "missing" }
  | { readonly kind: "directory" }
  | { readonly kind: "too_large"; readonly sizeBytes: number }
  /** svg 栅格化失败（坏文件 / 转换器缺失）：调用方回 `internal`。 */
  | { readonly kind: "rasterize_failed" };

/** 字节的去向（R2 写成功才算导出成功；`sizeBytes` = 交给 sink 的字节数，写完核对）。 */
export type ComputerFileSink = (
  content: ReadableStream<Uint8Array>,
  sizeBytes: number,
) => Promise<void>;

export interface ComputerMachineStartOptions {
  /** 从这份 snapshot 恢复整个 rootfs（ADR-0254 §4）；缺省 = 干净镜像。恢复失败即抛（调用方退到重建）。 */
  readonly snapshotId?: string;
  /** DO 没有请求时容器还要活多久（之后由 alarm 每跳续命，见 `COMPUTER_KEEPALIVE_TICK_MS`）。 */
  readonly keepAliveMs: number;
}

export interface ComputerMachine {
  /** 机器此刻已起好、可以 exec（被平台停掉即 false）。 */
  running(): Promise<boolean>;
  /** 当前部署的镜像版本（`COMPUTER_IMAGE.version`）：snapshot 绑定它，变了即失效。 */
  imageVersion(): Promise<string>;
  /**
   * 起机（懒创建或从待机唤醒，ADR-0254 §3）。失败即抛。`env` 是容器启动参数，只由 `buildComputerStartEnv` 产出（ADR-0256 §6）；
   * 生产实现起机后注册出网拦截并装 CA（SIGLA-2198）。
   */
  start(env: ComputerStartEnv, options: ComputerMachineStartOptions): Promise<void>;
  /** 续命：重设容器的空闲存活时间（运行中每次 alarm 调；没在跑就什么都不做）。 */
  keepAlive(keepAliveMs: number): Promise<void>;
  /** 跑一条命令。机器中途不可用即抛。 */
  exec(request: ComputerMachineExecRequest): Promise<ComputerMachineExecResult>;
  /**
   * 杀掉一条 Run 起的全部进程（ADR-0254 §5）：Run 结束或取消时调。按进程环境里的 `SIGLA_RUN_ID` 认领（`exec` 打的标记），
   * 不碰别的 Run 的进程；机器没在跑 / 没有匹配进程都算成功。
   */
  killRun(runId: string): Promise<void>;
  /** 文件元数据（不存在不算错：`exists: false`）。 */
  statFile(path: string): Promise<ComputerFileStat>;
  /** 当前工作区占用（字节，`du -sb /workspace` 口径）：写前判 5 GB。 */
  workspaceUsageBytes(): Promise<number>;
  /** 读一页文本行（带总行数）；二进制 / 不存在 / 是目录各有自己的 kind。 */
  readFilePage(request: ComputerFileReadRequest): Promise<ComputerFileReadResult>;
  /** 整文件读回（`edit_file` 用）；超 `maxBytes` 回 `too_large`，不搬进 Worker。 */
  readFileText(path: string, maxBytes: number): Promise<ComputerFileTextResult>;
  /** 整文件写入，自动建父目录。失败即抛（空间判定在调用方，见 `exceedsWorkspaceLimit`）。 */
  writeFile(request: {
    readonly path: string;
    readonly content: string;
  }): Promise<{ readonly sizeBytes: number }>;
  /**
   * 用户上传的字节写入工作区（SIGLA-2204）：整文件、自动建父目录，字节走流（单文件上限 25 MB）；失败即抛。
   * 与 `writeFile` 分开是因为上传可能是二进制，不能经过字符串 / base64 的二次编码。
   */
  writeFileBytes(request: {
    readonly path: string;
    readonly content: ReadableStream<Uint8Array>;
    readonly sizeBytes: number;
  }): Promise<{ readonly sizeBytes: number }>;
  /** 日志轮转：`/workspace/.sigla/logs` 只留最近 `keep` 份（ADR-0257 §4）；没有日志目录算成功。 */
  pruneLogs(keep: number): Promise<void>;
  /**
   * 把文件字节交给 sink（产物导出用）：只读，不改文件；超过 `maxBytes` 回 `too_large`、不调 sink。
   * `rasterizeToPng` 时先把 svg 转成 png（临时文件导出后删），交给 sink 的是 png 字节。
   */
  exportFile(
    request: ComputerFileExportRequest,
    sink: ComputerFileSink,
  ): Promise<ComputerFileExportResult>;
  /** 把 `/workspace` 备份到 R2（入待机第一步；R2 无 TTL，是更持久的一层）。失败即抛、不留对象。 */
  backupWorkspace(): Promise<ComputerWorkspaceBackup>;
  /** 用备份替换 `/workspace`（重建路径，干净镜像起机之后）。失败即抛。 */
  restoreWorkspace(backup: ComputerWorkspaceBackup): Promise<void>;
  /** 写一份 rootfs snapshot（入待机第二步，与备份串行，SIGLA-2193 FINDINGS §5）。 */
  snapshot(): Promise<{ readonly id: string }>;
  /** 停实例（入待机最后一步）。 */
  stop(): Promise<void>;
  /** 删一份旧备份的 R2 对象（新的写成功之后）；已不存在算成功。 */
  deleteWorkspaceBackup(backup: ComputerWorkspaceBackup): Promise<void>;
  /** 删一份旧 snapshot 在镜像仓库里的两个 tag（`rootfs-snapshot-*` / `rootfs-set-*`）；已不存在算成功。 */
  deleteSnapshot(snapshotId: string): Promise<void>;
}
