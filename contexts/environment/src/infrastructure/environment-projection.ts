import {
  computeReconnectDelay,
  CoreIdentityChangedError,
  CoreRpcError,
  CoreSessionError,
  DEFAULT_RPC_TIMEOUT_MS,
  isCoreRpcTimeout,
  readSessionDirectory,
  readSessionTerminal,
  type CoreEventNotification,
  type CoreEventSubscription,
  type CoreRpcSession,
} from "@sigo/hc-rpc";
import { z } from "zod";

import {
  coreDisplayName,
  coreMachineSchema,
  normalizeMachineTargetState,
  type CoreMachine,
  type DirectoryFreshness,
  type EnvironmentDirectory,
  type EnvironmentSnapshotReason,
  type EnvironmentStreamEvent,
  type LocalCoreStatus,
  type MachineTargetStatus,
  type ProjectedCoreDirectory,
  type ProjectedTerminal,
  type ProjectedTerminalProgram,
} from "../contract.ts";
import type { CoreLogRecordInput } from "./core-log.ts";
import type {
  LocalCoreSessionManager,
  LocalCoreSessionOpenedEvent,
  LocalCoreStatusChangedEvent,
} from "./local-core-manager.ts";

const DEFAULT_EVENT_IDLE_TIMEOUT_MS = 45_000;
const DEFAULT_RESUBSCRIBE_BASE_MS = 250;
const DEFAULT_RESUBSCRIBE_MAX_MS = 5_000;

/** core 原始终端事实：保留全部未知字段，供目录与 Stage 4 AgentProjection 复用同一份事实来源。 */
const coreRawTerminalSchema: z.ZodObject<
  {
    address: z.ZodString;
    name: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    title: z.ZodOptional<z.ZodString>;
    state: z.ZodEnum<{ live: "live"; finished: "finished" }>;
    cwd: z.ZodOptional<z.ZodString>;
    argv: z.ZodOptional<z.ZodArray<z.ZodString>>;
    foreground: z.ZodOptional<
      z.ZodNullable<
        z.ZodObject<
          {
            cwd: z.ZodOptional<z.ZodString>;
            argv: z.ZodOptional<z.ZodArray<z.ZodString>>;
          },
          z.core.$loose
        >
      >
    >;
    status: z.ZodOptional<
      z.ZodNullable<
        z.ZodObject<
          {
            app: z.ZodOptional<z.ZodString>;
          },
          z.core.$loose
        >
      >
    >;
    labels: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    exit_code: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    finished_ms: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  },
  z.core.$loose
> = z.looseObject({
  address: z.string().min(1),
  name: z.string().nullable().optional(),
  title: z.string().optional(),
  state: z.enum(["live", "finished"]),
  cwd: z.string().max(4096).optional(),
  argv: z.array(z.string()).optional(),
  foreground: z
    .looseObject({
      cwd: z.string().max(4096).optional(),
      argv: z.array(z.string()).optional(),
    })
    .nullish(),
  status: z
    .looseObject({
      app: z.string().optional(),
    })
    .nullish(),
  labels: z.record(z.string(), z.string()).optional(),
  exit_code: z.number().int().nullish(),
  finished_ms: z.number().int().nonnegative().nullish(),
});

export type CoreRawTerminal = z.infer<typeof coreRawTerminalSchema>;

const coreDirectoryReplySchema = z.object({
  terminals: z.array(z.unknown()).optional(),
  machines: z.array(z.unknown()).optional(),
});

const docEventDataSchema = z.object({
  name: z.string().min(1),
  version: z.number().int().nonnegative().optional(),
});

const finishedEventDataSchema = z.object({
  exit_code: z.number().int().nullish(),
  finished_ms: z.number().int().nonnegative().nullish(),
  reason: z.string().nullish(),
  signal: z.string().nullish(),
});

const labelsEventDataSchema = z.object({
  labels: z.record(z.string(), z.string()),
});

const titleEventDataSchema = z.union([z.string(), z.object({ title: z.string() })]);

const foregroundEventDataSchema = z
  .looseObject({
    cwd: z.string().max(4096).optional(),
    argv: z.array(z.string()).optional(),
  })
  .nullish();

const statusEventDataSchema = z.looseObject({
  status: z
    .looseObject({
      app: z.string().optional(),
    })
    .nullish(),
});

export type EnvironmentDeltaOrigin = "snapshot" | "event" | "missed";

/** 供 Stage 4（SIGO-261 Inbox & 通知）区分历史快照恢复与新变化的终端增量回调负荷。 */
export interface EnvironmentTerminalDelta {
  readonly coreId: string;
  readonly coreName: string | null;
  readonly origin: EnvironmentDeltaOrigin;
  readonly generation: number;
  readonly seq: number;
  readonly terminals: ReadonlyMap<string, CoreRawTerminal>;
  /** 该本机 core 当前已知的机器目标列表（供 AgentProjection 投影远端机器终端与父子关系）。 */
  readonly machines?: readonly CoreMachine[];
  readonly changedAddress?: string;
  readonly eventType?: string;
  /** 本机 core 因切换/清理而移除时为 true，通知下游丢弃该 core 及其路由机器的投影。 */
  readonly removed?: boolean;
}

/** 供 Stage 4（SIGO-261 LayoutWatchHub）挂载的共享文档失效信号。 */
export interface DocInvalidatedEvent {
  readonly coreId: string;
  readonly docName: string;
  readonly version?: number;
  readonly reason: "snapshot" | "event" | "missed" | "resync";
}

export interface EnvironmentProjectionSnapshot {
  readonly revision: number;
  readonly generation: number;
  readonly directory: EnvironmentDirectory;
  readonly localCore: LocalCoreStatus;
  readonly machines: readonly MachineTargetStatus[];
}

export interface HostSyncTriggerEvent {
  readonly path: string;
  readonly coreId: string;
  readonly reason: "initial" | "reconnect" | "missed" | "resync" | "event" | "refresh";
  readonly fallbackMachines?: readonly CoreMachine[];
}

export interface UpdateMachinesOptions {
  readonly blockedNames?: ReadonlySet<string>;
  readonly recoveredIds?: readonly string[];
}

export interface ProjectedLocalCoreView {
  readonly path: string;
  readonly coreId: string;
  readonly coreName: string | null;
  readonly session: CoreRpcSession;
  readonly status: LocalCoreStatus;
  readonly machineStatuses: ReadonlyMap<string, MachineTargetStatus>;
  readonly blockedMachineNames: ReadonlySet<string>;
  readonly directory: {
    readonly terminals: readonly CoreRawTerminal[];
    readonly machines: readonly CoreMachine[];
  };
}

export interface ProjectedTerminalCandidate {
  readonly localCorePath: string;
  readonly localCoreId: string;
  readonly coreId: string;
  readonly address: string;
  readonly state: "live" | "finished";
  readonly machineName?: string;
}

export interface EnvironmentProjectionOptions {
  environmentId: string;
  environmentName: () => string;
  paths: () => readonly string[] | Promise<readonly string[]>;
  manager: LocalCoreSessionManager;
  /** 事件通道空闲超时（毫秒），默认 45000；可由 `SIGO_CORE_EVENT_IDLE_MS` 覆盖。 */
  eventIdleTimeoutMs?: number;
  /** 事件流单独中断后重订阅退避基础时长（毫秒），默认 250。 */
  resubscribeBaseDelayMs?: number;
  /** 事件流重订阅退避上限（毫秒），默认 5000。 */
  resubscribeMaxDelayMs?: number;
  /** 按需补读（`terminal.list` / `terminal.get`）超时（毫秒），默认 3000。 */
  supplementaryTimeoutMs?: number;
  /** 可选程序解析器（由调用方注入，识别终端运行的程序供标签名展示）。 */
  resolveProgram?: (
    app: string | null | undefined,
    argv: readonly string[],
  ) => ProjectedTerminalProgram | undefined;
  now?: () => number;
  random?: () => number;
  onDiagnostic?: (event: CoreLogRecordInput) => void;
}

interface ProjectedTerminalEntry {
  raw: CoreRawTerminal;
  seq: number;
}

interface ProjectedLocalCore {
  readonly path: string;
  coreId: string;
  coreName: string | null;
  sessionGeneration: number;
  snapshotGeneration: number;
  seq: number;
  ready: boolean;
  subscription: CoreEventSubscription | undefined;
  subscribing: Promise<void> | undefined;
  resubscribeTimer: ReturnType<typeof setTimeout> | undefined;
  resubscribeAttempt: number;
  status: LocalCoreStatus;
  terminals: Map<string, ProjectedTerminalEntry>;
  deletedSeq: Map<string, number>;
  machines: CoreMachine[];
  machineStatuses: Map<string, MachineTargetStatus>;
  blockedMachineNames: Set<string>;
  /** 收到 `missed` 后等待 `machine.list` 核对永久身份期间为真，防止未验身份的同名新终端覆盖合法快照。 */
  pendingMachineVerify: boolean;
  /** 机器目标断线/身份失配前最后一次在线的终端快照（按永久 machine.id 索引），恢复后清空对齐新快照。 */
  staleMachineTerminals: Map<string, CoreRawTerminal[]>;
}

function readEnvPositiveInt(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

function parseRawTerminals(items: readonly unknown[]): CoreRawTerminal[] {
  const result: CoreRawTerminal[] = [];
  for (const item of items) {
    const parsed = coreRawTerminalSchema.safeParse(item);
    if (parsed.success) result.push(parsed.data);
  }
  return result;
}

function parseMachines(items: readonly unknown[] | undefined): CoreMachine[] {
  if (!items) return [];
  const result: CoreMachine[] = [];
  for (const item of items) {
    const parsed = coreMachineSchema.safeParse(item);
    if (parsed.success) result.push(parsed.data);
  }
  return result;
}

function projectTerminal(
  raw: CoreRawTerminal,
  address = raw.address,
  resolveProgram?: EnvironmentProjectionOptions["resolveProgram"],
): ProjectedTerminal {
  const cwd = raw.foreground?.cwd ?? raw.cwd;
  const running = raw.foreground?.argv?.length ? raw.foreground.argv : (raw.argv ?? []);
  const program = resolveProgram?.(raw.status?.app, running);
  return {
    address,
    name: raw.name ?? null,
    title: raw.title ?? "",
    state: raw.state,
    ...(cwd !== undefined && { cwd }),
    ...(program !== undefined && { program }),
    ...(raw.state === "finished" && { exitCode: raw.exit_code ?? null }),
    ...(raw.state === "finished" &&
      raw.finished_ms !== null &&
      raw.finished_ms !== undefined && { finishedAt: raw.finished_ms }),
  };
}

function mergeRawTerminal(
  existing: CoreRawTerminal | undefined,
  incoming: CoreRawTerminal,
): CoreRawTerminal {
  if (!existing) return incoming;
  return {
    ...existing,
    ...incoming,
    ...(incoming.argv === undefined && existing.argv !== undefined ? { argv: existing.argv } : {}),
    ...(incoming.foreground === undefined && existing.foreground !== undefined
      ? { foreground: existing.foreground }
      : {}),
    ...(incoming.status === undefined && existing.status !== undefined
      ? { status: existing.status }
      : {}),
    ...(incoming.labels === undefined && existing.labels !== undefined
      ? { labels: existing.labels }
      : {}),
    ...(incoming.exit_code === undefined && existing.exit_code !== undefined
      ? { exit_code: existing.exit_code }
      : {}),
    ...(incoming.finished_ms === undefined && existing.finished_ms !== undefined
      ? { finished_ms: existing.finished_ms }
      : {}),
  };
}

function sameProjectedTerminal(a: ProjectedTerminal | undefined, b: ProjectedTerminal): boolean {
  if (!a) return false;
  return (
    a.address === b.address &&
    a.name === b.name &&
    a.title === b.title &&
    a.state === b.state &&
    a.cwd === b.cwd &&
    a.exitCode === b.exitCode &&
    a.finishedAt === b.finishedAt &&
    a.program?.key === b.program?.key &&
    a.program?.name === b.program?.name &&
    a.program?.agent === b.program?.agent
  );
}

/**
 * 共享本机 core 实时环境投影（SIGO-258）：
 * - 每条本机 core 的共享 `CoreRpcSession` 仅维持**唯一一条**逻辑 `events.subscribe` 订阅（同时接收终端与共享文档事件）。
 * - 首帧快照建立目录索引并按序消费增量；事件流单独中断但控制会话仍活时保留上次目录、标待同步并自动退避重订阅。
 * - `missed` 快照与按需补读通过 `(snapshotGeneration, seq)` 与删除墓碑防止并发更新被旧响应覆盖、删除被旧响应复活。
 * - 为 Stage 4 预留 `subscribeDeltas(origin)`、`onDocInvalidated`、`updateMachines` 干净扩展点。
 */
export class EnvironmentProjection {
  readonly #environmentId: string;
  readonly #environmentName: () => string;
  readonly #paths: () => readonly string[] | Promise<readonly string[]>;
  readonly #manager: LocalCoreSessionManager;
  readonly #eventIdleTimeoutMs: number;
  readonly #resubscribeBaseDelayMs: number;
  readonly #resubscribeMaxDelayMs: number;
  readonly #supplementaryTimeoutMs: number;
  readonly #resolveProgram: EnvironmentProjectionOptions["resolveProgram"];
  readonly #now: () => number;
  readonly #random: (() => number) | undefined;
  readonly #onDiagnostic: ((event: CoreLogRecordInput) => void) | undefined;

  readonly #cores = new Map<string, ProjectedLocalCore>();
  readonly #streamListeners = new Set<(event: EnvironmentStreamEvent) => void>();
  readonly #deltaListeners = new Set<(delta: EnvironmentTerminalDelta) => void>();
  readonly #docListeners = new Set<(event: DocInvalidatedEvent) => void>();
  readonly #hostSyncListeners = new Set<(event: HostSyncTriggerEvent) => void>();
  readonly #unwatchSessionOpened: () => void;
  readonly #unwatchStatusChanged: () => void;

  #revision = 0;
  #generation = 0;
  #closed = false;

  constructor(options: EnvironmentProjectionOptions) {
    this.#environmentId = options.environmentId;
    this.#environmentName = options.environmentName;
    this.#paths = options.paths;
    this.#manager = options.manager;
    this.#eventIdleTimeoutMs =
      options.eventIdleTimeoutMs ??
      readEnvPositiveInt("SIGO_CORE_EVENT_IDLE_MS") ??
      DEFAULT_EVENT_IDLE_TIMEOUT_MS;
    this.#resubscribeBaseDelayMs = options.resubscribeBaseDelayMs ?? DEFAULT_RESUBSCRIBE_BASE_MS;
    this.#resubscribeMaxDelayMs = options.resubscribeMaxDelayMs ?? DEFAULT_RESUBSCRIBE_MAX_MS;
    this.#supplementaryTimeoutMs = options.supplementaryTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.#resolveProgram = options.resolveProgram;
    this.#now = options.now ?? Date.now;
    this.#random = options.random;
    this.#onDiagnostic = options.onDiagnostic;

    this.#unwatchSessionOpened = this.#manager.onSessionOpened((event) => {
      this.#handleSessionOpened(event);
    });
    this.#unwatchStatusChanged = this.#manager.onStatusChanged((event) => {
      this.#handleStatusChanged(event);
    });
  }

  /** 订阅统一环境投影流事件（供 `/api/environment/stream` 使用）。 */
  subscribeStream(listener: (event: EnvironmentStreamEvent) => void): () => void {
    this.#streamListeners.add(listener);
    return () => {
      this.#streamListeners.delete(listener);
    };
  }

  /** 订阅带来源标记（`snapshot` / `event` / `missed`）的终端原始事实增量（供 SIGO-261 Inbox & 通知使用）。 */
  subscribeDeltas(listener: (delta: EnvironmentTerminalDelta) => void): () => void {
    this.#deltaListeners.add(listener);
    return () => {
      this.#deltaListeners.delete(listener);
    };
  }

  /** 订阅共享文档失效信号（供 SIGO-261 LayoutWatchHub 挂载，复用同一事件流）。 */
  onDocInvalidated(listener: (event: DocInvalidatedEvent) => void): () => void {
    this.#docListeners.add(listener);
    return () => {
      this.#docListeners.delete(listener);
    };
  }

  /** 订阅宿主 core 需要同步机器目标状态的信号（供 `MachineTargetProjection` 统一调度 `machine.list`）。 */
  onHostSync(listener: (event: HostSyncTriggerEvent) => void): () => void {
    this.#hostSyncListeners.add(listener);
    return () => {
      this.#hostSyncListeners.delete(listener);
    };
  }

  /** 对指定宿主 core 触发一次受保护的终端补读（用于机器目标恢复后对齐新终端快照）。 */
  async syncHostTerminals(path: string, signal?: AbortSignal): Promise<void> {
    if (this.#closed) return;
    const core = this.#cores.get(path);
    const session = this.#manager.getOpenSession(path);
    if (!core || !core.ready || !session || session.state !== "open") return;
    await this.#supplementDirectory(
      core,
      session,
      core.snapshotGeneration,
      core.seq,
      signal,
      false,
    );
  }

  /** 机器目标状态合入扩展点（供 SIGO-259 `machine.list` 调度器写入每目标状态、新鲜度与身份拦截表）。 */
  updateMachines(
    localCoreId: string,
    machines: readonly CoreMachine[],
    statuses?: ReadonlyMap<string, MachineTargetStatus>,
    options: UpdateMachinesOptions = {},
  ): void {
    let matched: ProjectedLocalCore | undefined;
    for (const core of this.#cores.values()) {
      if (core.coreId === localCoreId) {
        matched = core;
        break;
      }
    }
    if (!matched) return;

    const nextBlocked = options.blockedNames
      ? new Set(options.blockedNames)
      : matched.blockedMachineNames;
    const nextStatuses = statuses ? new Map(statuses) : matched.machineStatuses;
    const nextMachines = [...machines];

    // 先对未受身份拦截的旧在线机器做快照备份；若刚收到 missed 正在核对身份，则保留 missed 前的合法快照，
    // 绝不让同址新 core 的终端覆盖旧目标的断线前备份。
    if (!matched.pendingMachineVerify) {
      this.#snapshotOnlineMachineTerminals(matched, nextBlocked, nextStatuses);
    }

    const wasPendingVerify = matched.pendingMachineVerify;
    matched.pendingMachineVerify = false;

    const unchanged =
      !wasPendingVerify &&
      JSON.stringify(matched.machines) === JSON.stringify(nextMachines) &&
      JSON.stringify([...matched.machineStatuses.entries()]) ===
        JSON.stringify([...nextStatuses.entries()]) &&
      matched.blockedMachineNames.size === nextBlocked.size &&
      [...matched.blockedMachineNames].every((name) => nextBlocked.has(name));

    matched.machines = nextMachines;
    matched.machineStatuses = nextStatuses;
    matched.blockedMachineNames = nextBlocked;

    // 清除身份已验证恢复的机器目标的离线备份；已移除且未锁定的目标也清理备份。
    const recoveredSet = new Set(options.recoveredIds ?? []);
    const activeIds = new Set(nextMachines.map((machine) => machine.id));
    for (const id of matched.staleMachineTerminals.keys()) {
      if (recoveredSet.has(id) || !activeIds.has(id)) {
        matched.staleMachineTerminals.delete(id);
      }
    }

    // 移除已被身份拦截的 `machine.name/` 前缀的实时终端，绝不把同址新 core 终端留给旧目标。
    if (nextBlocked.size > 0) {
      for (const address of matched.terminals.keys()) {
        const slash = address.indexOf("/");
        if (slash > 0 && nextBlocked.has(address.slice(0, slash))) {
          matched.terminals.delete(address);
        }
      }
    }

    if (!unchanged && matched.ready) {
      this.#emitSnapshot("resync");
      this.#emitDelta(matched, "snapshot");
      this.#emitMachineDocsInvalidated(matched, wasPendingVerify ? "missed" : "resync");
    }
  }

  /** 读取当前所有已就绪本机 core 的原始终端快照与机器列表（供后加入的 `subscribeDeltas` 消费方同步基线）。 */
  currentDeltas(): EnvironmentTerminalDelta[] {
    const result: EnvironmentTerminalDelta[] = [];
    for (const core of this.#cores.values()) {
      if (!core.ready) continue;
      const terminals = new Map<string, CoreRawTerminal>();
      for (const [address, entry] of core.terminals) {
        if (this.#isBlockedAddress(core, address)) continue;
        terminals.set(address, entry.raw);
      }
      result.push({
        coreId: core.coreId,
        coreName: core.coreName,
        origin: "snapshot",
        generation: core.sessionGeneration,
        seq: core.seq,
        terminals,
        machines: [...core.machines],
      });
    }
    return result;
  }

  /** 复用已打开的共享本机 core 控制会话按需补读单个终端（`terminal.get`），不另开短连接。 */
  readTerminal(coreId: string, address: string, signal?: AbortSignal): Promise<unknown> {
    for (const core of this.#cores.values()) {
      if (core.coreId !== coreId) continue;
      if (this.#isBlockedAddress(core, address)) {
        return Promise.reject(
          new CoreSessionError("rpc", "protocol_error", {
            method: "terminal.get",
            message: "Machine target identity mismatch.",
          }),
        );
      }
      const session = this.#manager.getOpenSession(core.path);
      if (session && session.coreId === coreId) {
        return readSessionTerminal(session, address, signal);
      }
    }
    return Promise.reject(
      new CoreSessionError("stream", "closed", {
        method: "terminal.get",
        message: "Local core session is not open.",
      }),
    );
  }

  /** 读取当前最新投影快照；尚未同步过任何 core 时返回 undefined。 */
  getSnapshot(): EnvironmentProjectionSnapshot | undefined {
    const readyCores = [...this.#cores.values()].filter((core) => core.ready);
    if (readyCores.length === 0) return undefined;
    const { directory, localCore, machines } = this.#buildDirectory();
    return {
      revision: Math.max(1, this.#revision),
      generation: this.#generation,
      directory,
      localCore,
      machines,
    };
  }

  /** 仅返回当前处于打开会话的本机 core 视图（供 `CoreSessions` 零轮询目录与寻址使用）。 */
  listLocalViews(activePaths: readonly string[]): ProjectedLocalCoreView[] {
    const allowed = new Set(activePaths);
    const views: ProjectedLocalCoreView[] = [];
    for (const [path, core] of this.#cores) {
      if (!allowed.has(path) || !core.ready) continue;
      const session = this.#manager.getOpenSession(path);
      if (!session || session.coreId !== core.coreId) continue;
      views.push({
        path,
        coreId: core.coreId,
        coreName: core.coreName,
        session,
        status: this.#manager.status(path) ?? core.status,
        machineStatuses: new Map(core.machineStatuses),
        blockedMachineNames: new Set(core.blockedMachineNames),
        directory: {
          terminals: this.#collectViewTerminals(core),
          machines: [...core.machines],
        },
      });
    }
    return views;
  }

  /** 从共享投影快速定位候选终端（不触发 `terminal.list`）。 */
  findCandidate(coreId: string, address: string): ProjectedTerminalCandidate | undefined {
    for (const core of this.#cores.values()) {
      if (!core.ready) continue;
      if (core.coreId === coreId) {
        const entry = core.terminals.get(address);
        if (!entry) return undefined;
        return {
          localCorePath: core.path,
          localCoreId: core.coreId,
          coreId: core.coreId,
          address,
          state: entry.raw.state,
        };
      }
      for (const machine of core.machines) {
        if (machine.id !== coreId) continue;
        if (
          core.blockedMachineNames.has(machine.name) ||
          core.machineStatuses.get(machine.id)?.state === "identity_mismatch"
        ) {
          return undefined;
        }
        const fullAddress = `${machine.name}/${address}`;
        const entry = core.terminals.get(fullAddress);
        if (!entry) return undefined;
        return {
          localCorePath: core.path,
          localCoreId: core.coreId,
          coreId: machine.id,
          address,
          state: entry.raw.state,
          machineName: machine.name,
        };
      }
    }
    return undefined;
  }

  /** 确保当前活跃本机 core 均已建立共享会话与唯一事件订阅，返回可用投影快照。 */
  async ensureReady(signal?: AbortSignal): Promise<EnvironmentProjectionSnapshot> {
    const activePaths = [...new Set(await this.#paths())];
    if (activePaths.length === 0) {
      // 本机扫描暂时为空（例如 `hc server stop` 删掉 socket 文件）时不销毁已有重连中的核心条目，
      // 保留会话状态机的自动退避重连与向客户端推送 `reconnecting` 状态的能力；切换来源走 `reset()`。
      throw new CoreSessionError("connect", "connect_failed", {
        message: "No local core socket is available.",
      });
    }
    this.#prune(activePaths);

    const results = await Promise.allSettled(
      activePaths.map((path) => this.#ensureCoreReady(path, signal)),
    );
    signal?.throwIfAborted();

    const anyOpen = activePaths.some((path) => {
      const core = this.#cores.get(path);
      return Boolean(core?.ready && this.#manager.getOpenSession(path));
    });
    if (!anyOpen) {
      const firstRejected = results.find((result) => result.status === "rejected")?.reason;
      if (
        firstRejected instanceof CoreSessionError ||
        firstRejected instanceof CoreIdentityChangedError
      ) {
        throw firstRejected;
      }
      if (firstRejected instanceof Error) throw firstRejected;
      throw new CoreSessionError("connect", "connect_failed", {
        message: "No local core session is open.",
      });
    }
    const snapshot = this.getSnapshot();
    if (!snapshot) {
      throw new CoreSessionError("stream", "closed", {
        message: "Environment projection snapshot is not ready.",
      });
    }
    return snapshot;
  }

  /** 显式强刷目录（用于按需核对 `/api/terminals { refresh: true }`）：执行一次受保护补读并返回投影。 */
  async refresh(signal?: AbortSignal): Promise<EnvironmentProjectionSnapshot> {
    const activePaths = [...new Set(await this.#paths())];
    if (activePaths.length === 0) {
      throw new CoreSessionError("connect", "connect_failed", {
        message: "No local core socket is available.",
      });
    }
    this.#prune(activePaths);

    const results = await Promise.allSettled(
      activePaths.map(async (path) => {
        await this.#ensureCoreReady(path, signal);
        const core = this.#cores.get(path);
        const session = this.#manager.getOpenSession(path);
        if (!core || !session) {
          throw new CoreSessionError("stream", "closed", {
            method: "terminal.list",
            message: "Local core session is not open.",
          });
        }
        await this.#supplementDirectory(
          core,
          session,
          core.snapshotGeneration,
          core.seq,
          signal,
          true,
        );
        this.#emitHostSync({ path, coreId: core.coreId, reason: "refresh" });
      }),
    );
    signal?.throwIfAborted();

    const anyFulfilled = results.some((result) => result.status === "fulfilled");
    if (!anyFulfilled) {
      const firstRejected = results.find((result) => result.status === "rejected")?.reason;
      if (
        firstRejected instanceof CoreSessionError ||
        firstRejected instanceof CoreIdentityChangedError
      ) {
        throw firstRejected;
      }
      if (firstRejected instanceof Error) throw firstRejected;
      throw new CoreSessionError("connect", "connect_failed", {
        message: "No local core session is open.",
      });
    }
    const snapshot = this.getSnapshot();
    if (!snapshot) {
      throw new CoreSessionError("stream", "closed", {
        message: "Environment projection snapshot is not ready.",
      });
    }
    return snapshot;
  }

  /** 重置全部订阅与投影（切换 core 选择时调用）。 */
  reset(): void {
    const removed: ProjectedLocalCore[] = [];
    for (const core of this.#cores.values()) {
      if (core.ready) removed.push(core);
      this.#disposeCore(core);
    }
    this.#cores.clear();
    for (const core of removed) {
      this.#emitCoreRemoved(core);
    }
  }

  /** 停止投影并释放全部监听器与定时器。 */
  close(): void {
    this.#closed = true;
    this.#unwatchSessionOpened();
    this.#unwatchStatusChanged();
    this.reset();
    this.#streamListeners.clear();
    this.#deltaListeners.clear();
    this.#docListeners.clear();
    this.#hostSyncListeners.clear();
  }

  #prune(activePaths: readonly string[]): void {
    this.#manager.prune(activePaths);
    const keep = new Set(activePaths);
    const removed: ProjectedLocalCore[] = [];
    for (const [path, core] of this.#cores) {
      if (keep.has(path)) continue;
      if (core.ready) removed.push(core);
      this.#disposeCore(core);
      this.#cores.delete(path);
    }
    for (const core of removed) {
      this.#emitCoreRemoved(core);
    }
    if (removed.length > 0 && this.getSnapshot()) {
      this.#emitSnapshot("resync");
    }
  }

  #disposeCore(core: ProjectedLocalCore): void {
    if (core.resubscribeTimer) {
      clearTimeout(core.resubscribeTimer);
      core.resubscribeTimer = undefined;
    }
    const sub = core.subscription;
    core.subscription = undefined;
    sub?.close("Environment projection disposed.");
  }

  async #ensureCoreReady(path: string, signal?: AbortSignal): Promise<void> {
    if (this.#closed) {
      throw new CoreSessionError("stream", "closed", {
        message: "Environment projection is closed.",
      });
    }
    const existing = this.#cores.get(path);
    const open = this.#manager.getOpenSession(path);
    if (
      existing?.ready &&
      open &&
      existing.sessionGeneration === open.generation &&
      (existing.subscription?.state === "open" || existing.resubscribeTimer !== undefined)
    ) {
      return;
    }

    const { session, status } = await this.#manager.ensureConnected(path, signal);
    const core = this.#ensureCoreEntry(path, session, status);
    if (
      core.ready &&
      core.sessionGeneration === session.generation &&
      core.subscription?.state === "open"
    ) {
      return;
    }
    await this.#startSubscription(core, session, "initial", signal);
  }

  #ensureCoreEntry(
    path: string,
    session: CoreRpcSession,
    status: LocalCoreStatus,
  ): ProjectedLocalCore {
    let core = this.#cores.get(path);
    if (!core) {
      core = {
        path,
        coreId: session.coreId,
        coreName: session.coreName,
        sessionGeneration: session.generation,
        snapshotGeneration: 0,
        seq: 0,
        ready: false,
        subscription: undefined,
        subscribing: undefined,
        resubscribeTimer: undefined,
        resubscribeAttempt: 0,
        status,
        terminals: new Map(),
        deletedSeq: new Map(),
        machines: [],
        machineStatuses: new Map(),
        blockedMachineNames: new Set(),
        pendingMachineVerify: false,
        staleMachineTerminals: new Map(),
      };
      this.#cores.set(path, core);
    }
    return core;
  }

  #handleSessionOpened(event: LocalCoreSessionOpenedEvent): void {
    if (this.#closed) return;
    const core = this.#cores.get(event.path);
    if (!core) return;
    if (
      core.sessionGeneration === event.session.generation &&
      core.subscription?.state === "open"
    ) {
      return;
    }
    // 重连到新一代次会话：立即在同会话上建立唯一逻辑事件订阅并重同步快照。
    void this.#startSubscription(
      core,
      event.session,
      event.recovered ? "reconnect" : "initial",
    ).catch(() => {
      // 失败时在 #startSubscription 内排退避重订阅或交给会话状态机。
    });
  }

  #suppressStatusEmit = false;

  #handleStatusChanged(event: LocalCoreStatusChangedEvent): void {
    if (this.#closed) return;
    const core = this.#cores.get(event.path);
    if (!core) return;
    const previous = core.status;
    core.status = event.status;
    if (!core.ready || this.#suppressStatusEmit) return;
    if (
      previous.state === event.status.state &&
      previous.freshness === event.status.freshness &&
      previous.attempt === event.status.attempt &&
      previous.nextRetryAt === event.status.nextRetryAt &&
      previous.lastErrorCode === event.status.lastErrorCode &&
      previous.suspended === event.status.suspended
    ) {
      return;
    }
    this.#emitStatus();
  }

  async #startSubscription(
    core: ProjectedLocalCore,
    session: CoreRpcSession,
    reason: EnvironmentSnapshotReason,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.#closed || session.state !== "open") return;
    if (core.subscribing && core.sessionGeneration === session.generation) {
      return core.subscribing;
    }

    if (core.resubscribeTimer) {
      clearTimeout(core.resubscribeTimer);
      core.resubscribeTimer = undefined;
    }

    const oldSub = core.subscription;
    core.subscription = undefined;
    oldSub?.close("Replacing core event subscription.");

    core.coreId = session.coreId;
    core.coreName = session.coreName;
    core.sessionGeneration = session.generation;

    const run = (async () => {
      let sub: CoreEventSubscription;
      try {
        // 先不传同步 onEvent/onClose，待首包 snapshot 初始化完 terminals 后再注册并顺序 flush buffered 事件与关闭，
        // 避免同 chunk 到达的增量事件被下方 terminals.clear() 抹掉或同包 CLOSE 触发 TDZ。
        sub = await session.subscribeEvents({
          timeoutMs: this.#supplementaryTimeoutMs,
          idleTimeoutMs: this.#eventIdleTimeoutMs,
          ...(signal && { signal }),
        });
      } catch (subscribeError) {
        const unsupportedEvents =
          (subscribeError instanceof CoreSessionError &&
            subscribeError.stage === "rpc" &&
            subscribeError.code === "protocol_error") ||
          subscribeError instanceof CoreRpcError ||
          (subscribeError instanceof Error &&
            subscribeError.message.includes("Missing core event"));
        if (!unsupportedEvents || session.state !== "open" || signal?.aborted) {
          throw subscribeError;
        }
        // 兼容不支持 events.subscribe 的极简/旧版 core：退回一次 terminal.list 建立初始快照。
        const reply = await readSessionDirectory(session, {
          finished: true,
          timeoutMs: this.#supplementaryTimeoutMs,
          ...(signal && { signal }),
        });
        if (this.#closed || this.#cores.get(core.path) !== core || session.state !== "open") {
          return;
        }
        const parsed = coreDirectoryReplySchema.safeParse(reply);
        this.#snapshotOnlineMachineTerminals(core);
        core.snapshotGeneration += 1;
        core.seq = 0;
        core.deletedSeq.clear();
        core.terminals.clear();
        if (parsed.success) {
          const fallbackMachines = parseMachines(parsed.data.machines);
          if (this.#hostSyncListeners.size > 0) {
            this.#emitHostSync({
              path: core.path,
              coreId: core.coreId,
              reason: reason === "reconnect" ? "reconnect" : "initial",
              fallbackMachines,
            });
          } else {
            core.machines = fallbackMachines;
          }
          for (const raw of parseRawTerminals(parsed.data.terminals ?? [])) {
            if (this.#isBlockedAddress(core, raw.address)) continue;
            core.terminals.set(raw.address, { raw, seq: 0 });
          }
        }
        this.#generation = Math.max(
          this.#generation + (reason === "reconnect" ? 1 : 0),
          session.generation,
        );
        const syncedAt = this.#now();
        this.#suppressStatusEmit = true;
        try {
          const updatedStatus = this.#manager.updateProjectionFreshness(core.path, "fresh", {
            syncedAt,
            errorStage: null,
            errorCode: null,
          });
          if (updatedStatus) core.status = updatedStatus;
        } finally {
          this.#suppressStatusEmit = false;
        }
        core.ready = true;
        this.#emitSnapshot(reason);
        this.#emitDelta(core, "snapshot");
        this.#emitCoreAndMachineDocsInvalidated(core, reason === "resync" ? "resync" : "snapshot");
        return;
      }

      if (this.#closed || this.#cores.get(core.path) !== core || session.state !== "open") {
        sub.close("Superseded during subscribe.");
        return;
      }

      core.subscription = sub;
      core.resubscribeAttempt = 0;
      this.#snapshotOnlineMachineTerminals(core);
      core.snapshotGeneration += 1;
      core.seq = sub.initial.seq;
      core.deletedSeq.clear();
      core.terminals.clear();

      for (const raw of parseRawTerminals(sub.initial.terminals)) {
        if (this.#isBlockedAddress(core, raw.address)) continue;
        core.terminals.set(raw.address, { raw, seq: sub.initial.seq });
      }
      this.#generation = Math.max(
        this.#generation + (reason === "reconnect" ? 1 : 0),
        session.generation,
      );

      // 先同步 manager 新鲜度（抑制前置 status），随后由下方 #emitSnapshot 统一发出。
      const syncedAt = this.#now();
      this.#suppressStatusEmit = true;
      try {
        const updatedStatus = this.#manager.updateProjectionFreshness(core.path, "fresh", {
          syncedAt,
          errorStage: null,
          errorCode: null,
        });
        if (updatedStatus) core.status = updatedStatus;
      } finally {
        this.#suppressStatusEmit = false;
      }
      core.ready = true;

      this.#emitSnapshot(reason);
      this.#emitDelta(core, "snapshot");
      this.#emitCoreAndMachineDocsInvalidated(core, reason === "resync" ? "resync" : "snapshot");
      this.#emitHostSync({
        path: core.path,
        coreId: core.coreId,
        reason: reason === "reconnect" ? "reconnect" : reason === "resync" ? "resync" : "initial",
      });

      // 首包快照落盘后再注册监听：先按序 flush 同 chunk 缓存的事件，再处理同包或后续 CLOSE（无 TDZ）。
      sub.onEvent((notification) => this.#handleEventNotification(core, session, notification));
      sub.onClose((error) => this.#handleSubscriptionClosed(core, session, sub, error));

      // 首帧快照后按需补读一次 terminal.list { all: true }，补齐未覆盖的已结束终端与 machines 列表；
      // 严守 (snapshotGeneration, startSeq) 与删除墓碑，绝不覆盖并发增量或复活已删终端。
      if (sub.state === "open") {
        const snapGen = core.snapshotGeneration;
        const startSeq = core.seq;
        void this.#supplementDirectory(core, session, snapGen, startSeq, undefined, false).catch(
          () => {
            // 补读超时/失败已在 #supplementDirectory 内按非致命降级处理。
          },
        );
      }
    })();

    core.subscribing = run;
    try {
      await run;
    } catch (error) {
      if (
        !this.#closed &&
        this.#cores.get(core.path) === core &&
        session.state === "open" &&
        this.#manager.getOpenSession(core.path) === session &&
        core.ready
      ) {
        const code =
          error instanceof CoreSessionError
            ? error.code
            : error instanceof CoreRpcError && typeof error.kind === "string"
              ? error.kind
              : "subscribe_failed";
        this.#manager.updateProjectionFreshness(core.path, "stale", {
          errorStage: error instanceof CoreSessionError ? error.stage : "rpc",
          errorCode: code,
        });
        this.#scheduleResubscribe(core, session);
      }
      throw error;
    } finally {
      if (core.subscribing === run) core.subscribing = undefined;
    }
  }

  #handleSubscriptionClosed(
    core: ProjectedLocalCore,
    session: CoreRpcSession,
    subscription: CoreEventSubscription,
    error: CoreSessionError,
  ): void {
    if (this.#closed || this.#cores.get(core.path) !== core) return;
    if (core.subscription !== subscription) return;
    core.subscription = undefined;

    // 底层控制会话已经关闭（真失联）：交由 LocalCoreSessionManager 重连状态机处理，不在此重复重订阅。
    if (session.state !== "open" || this.#manager.getOpenSession(core.path) !== session) {
      return;
    }

    // 事件流单独中断但控制会话仍打开：保留上次目录快照、标目录待同步（syncing），不判 core 失联。
    this.#emitDiagnostic({
      kind: "degraded",
      scope: "local_core",
      stage: error.code === "timeout" ? "heartbeat" : "close",
      code: error.code,
      outcome: "stale",
      sockets: [core.path],
      generation: session.generation,
    });
    const status = this.#manager.updateProjectionFreshness(core.path, "syncing", {
      errorStage: "stream",
      errorCode: error.code,
    });
    if (status) core.status = status;

    if (error.code === "timeout") {
      // 事件通道长时间静默：先经统一主动探测确认 core 仍活着；若探测失败，probeNow 会终结会话进入真失联流程。
      void session
        .probeNow("manual")
        .then(() => {
          if (
            !this.#closed &&
            this.#cores.get(core.path) === core &&
            session.state === "open" &&
            this.#manager.getOpenSession(core.path) === session
          ) {
            this.#scheduleResubscribe(core, session);
          }
        })
        .catch(() => {
          // probeNow 失败已自动关闭会话并触发 LocalCoreSessionManager 失联与重连。
        });
      return;
    }

    this.#scheduleResubscribe(core, session);
  }

  #scheduleResubscribe(core: ProjectedLocalCore, session: CoreRpcSession): void {
    if (
      this.#closed ||
      core.resubscribeTimer ||
      core.subscription?.state === "open" ||
      session.state !== "open" ||
      this.#manager.getOpenSession(core.path) !== session
    ) {
      return;
    }

    const delay = computeReconnectDelay(core.resubscribeAttempt, {
      baseDelayMs: this.#resubscribeBaseDelayMs,
      maxDelayMs: this.#resubscribeMaxDelayMs,
      ...(this.#random && { random: this.#random }),
    });
    core.resubscribeAttempt += 1;
    core.resubscribeTimer = setTimeout(() => {
      core.resubscribeTimer = undefined;
      if (
        this.#closed ||
        this.#cores.get(core.path) !== core ||
        session.state !== "open" ||
        this.#manager.getOpenSession(core.path) !== session
      ) {
        return;
      }
      void this.#startSubscription(core, session, "resync").catch(() => {
        // 失败已在 #startSubscription 内排下一次退避重订阅。
      });
    }, delay);
  }

  #handleEventNotification(
    core: ProjectedLocalCore,
    session: CoreRpcSession,
    notification: CoreEventNotification,
  ): void {
    if (this.#closed || this.#cores.get(core.path) !== core) return;
    if (notification.generation !== core.sessionGeneration) return;
    if (notification.kind === "heartbeat") return;

    if (notification.kind === "missed") {
      this.#snapshotOnlineMachineTerminals(core);
      if (this.#hostSyncListeners.size > 0 && core.machines.length > 0) {
        core.pendingMachineVerify = true;
      }
      core.snapshotGeneration += 1;
      core.seq = notification.seq;
      core.deletedSeq.clear();
      core.terminals.clear();
      for (const raw of parseRawTerminals(notification.terminals)) {
        if (this.#isBlockedAddress(core, raw.address)) continue;
        core.terminals.set(raw.address, { raw, seq: notification.seq });
      }
      const syncedAt = this.#now();
      this.#suppressStatusEmit = true;
      try {
        const updatedStatus = this.#manager.updateProjectionFreshness(core.path, "fresh", {
          syncedAt,
          errorStage: null,
          errorCode: null,
        });
        if (updatedStatus) core.status = updatedStatus;
      } finally {
        this.#suppressStatusEmit = false;
      }

      this.#emitSnapshot("missed");
      this.#emitDelta(core, "missed");
      this.#emitCoreAndMachineDocsInvalidated(core, "missed");
      this.#emitHostSync({
        path: core.path,
        coreId: core.coreId,
        reason: "missed",
      });

      const snapGen = core.snapshotGeneration;
      const startSeq = core.seq;
      void this.#supplementDirectory(core, session, snapGen, startSeq, undefined, false).catch(
        () => undefined,
      );
      return;
    }

    // 严格单调序号过滤：忽略旧于或等于当前 seq 的重复/迟到事件。
    if (notification.seq <= core.seq) return;
    core.seq = notification.seq;

    if (notification.type === "doc") {
      const parsed = docEventDataSchema.safeParse(notification.data);
      if (parsed.success) {
        this.#emitDocInvalidated({
          coreId: core.coreId,
          docName: parsed.data.name,
          ...(parsed.data.version !== undefined && { version: parsed.data.version }),
          reason: "event",
        });
      }
      return;
    }

    const address = notification.terminal;
    if (!address) return;
    if (this.#isBlockedAddress(core, address)) return;
    const slash = address.indexOf("/");
    if (slash > 0) {
      const machineName = address.slice(0, slash);
      if (!core.machines.some((machine) => machine.name === machineName)) {
        this.#emitHostSync({ path: core.path, coreId: core.coreId, reason: "event" });
      }
    }

    if (notification.type === "created") {
      const parsed = coreRawTerminalSchema.safeParse(notification.data);
      if (!parsed.success) {
        void this.#supplementTerminal(
          core,
          session,
          address,
          core.snapshotGeneration,
          notification.seq,
        );
        return;
      }
      const raw = parsed.data;
      const tombstone = core.deletedSeq.get(raw.address);
      if (tombstone !== undefined && tombstone >= notification.seq) return;
      core.terminals.set(raw.address, { raw, seq: notification.seq });
      this.#emitTerminalUpsert(core, raw);
      this.#emitDelta(core, "event", raw.address, "created");
      return;
    }

    if (notification.type === "removed") {
      core.deletedSeq.set(address, notification.seq);
      const existed = core.terminals.delete(address);
      if (existed) {
        this.#emitTerminalRemove(core, address);
        this.#emitDelta(core, "event", address, "removed");
      }
      return;
    }

    if (notification.type === "finished" || notification.type === "exited") {
      const details = finishedEventDataSchema.safeParse(notification.data);
      const existing = core.terminals.get(address);
      if (existing) {
        const updated: CoreRawTerminal = {
          ...existing.raw,
          state: "finished",
          ...(details.success && details.data.exit_code !== undefined
            ? { exit_code: details.data.exit_code }
            : {}),
          ...(details.success && details.data.finished_ms !== undefined
            ? { finished_ms: details.data.finished_ms }
            : {}),
        };
        core.terminals.set(address, { raw: updated, seq: notification.seq });
        this.#emitTerminalUpsert(core, updated);
        this.#emitDelta(core, "event", address, notification.type);
        const missingExitDetails =
          !details.success ||
          (details.data.exit_code === undefined && details.data.finished_ms === undefined);
        if (missingExitDetails) {
          void this.#supplementTerminal(
            core,
            session,
            address,
            core.snapshotGeneration,
            notification.seq,
          );
        }
      } else {
        // 事件指向当前索引里没有的已结束终端：按需补读 terminal.get。
        void this.#supplementTerminal(
          core,
          session,
          address,
          core.snapshotGeneration,
          notification.seq,
        );
      }
      return;
    }

    if (notification.type === "title") {
      const parsed = titleEventDataSchema.safeParse(notification.data);
      const existing = core.terminals.get(address);
      if (parsed.success && existing) {
        const title = typeof parsed.data === "string" ? parsed.data : parsed.data.title;
        const updated: CoreRawTerminal = { ...existing.raw, title };
        core.terminals.set(address, { raw: updated, seq: notification.seq });
        this.#emitTerminalUpsert(core, updated);
        this.#emitDelta(core, "event", address, "title");
      }
      return;
    }

    if (notification.type === "labels") {
      const parsed = labelsEventDataSchema.safeParse(notification.data);
      const existing = core.terminals.get(address);
      if (parsed.success && existing) {
        const updated: CoreRawTerminal = { ...existing.raw, labels: parsed.data.labels };
        core.terminals.set(address, { raw: updated, seq: notification.seq });
        this.#emitDelta(core, "event", address, "labels");
      }
      return;
    }

    if (notification.type === "foreground") {
      const parsed = foregroundEventDataSchema.safeParse(notification.data);
      const existing = core.terminals.get(address);
      if (parsed.success && existing) {
        const before = projectTerminal(existing.raw, existing.raw.address, this.#resolveProgram);
        const updated: CoreRawTerminal = {
          ...existing.raw,
          foreground: parsed.data ?? null,
        };
        core.terminals.set(address, { raw: updated, seq: notification.seq });
        const after = projectTerminal(updated, updated.address, this.#resolveProgram);
        if (!sameProjectedTerminal(before, after)) {
          this.#emitTerminalUpsert(core, updated);
        }
        this.#emitDelta(core, "event", address, "foreground");
      }
      return;
    }

    if (notification.type === "status") {
      const parsed = statusEventDataSchema.safeParse(notification.data);
      const existing = core.terminals.get(address);
      if (existing) {
        if (parsed.success && "status" in parsed.data) {
          const before = projectTerminal(existing.raw, existing.raw.address, this.#resolveProgram);
          const updated: CoreRawTerminal = {
            ...existing.raw,
            status: parsed.data.status ?? null,
          };
          core.terminals.set(address, { raw: updated, seq: notification.seq });
          const after = projectTerminal(updated, updated.address, this.#resolveProgram);
          if (!sameProjectedTerminal(before, after)) {
            this.#emitTerminalUpsert(core, updated);
          }
        } else {
          existing.seq = notification.seq;
        }
        this.#emitDelta(core, "event", address, "status");
      }
      return;
    }

    if (notification.type === "restarted") {
      const existing = core.terminals.get(address);
      if (existing) {
        const updated: CoreRawTerminal = {
          ...existing.raw,
          state: "live",
          exit_code: null,
          finished_ms: null,
        };
        core.terminals.set(address, { raw: updated, seq: notification.seq });
        this.#emitTerminalUpsert(core, updated);
        this.#emitDelta(core, "event", address, "restarted");
      }
      return;
    }

    // status / turn / keep / lost 等：保留最新序号并通知下游（如 Inbox）。
    const existing = core.terminals.get(address);
    if (existing) {
      existing.seq = notification.seq;
      this.#emitDelta(core, "event", address, notification.type);
    }
  }

  /**
   * 按需补读 `terminal.list { all: true }`：补齐事件快照未覆盖的已结束终端与机器目标。
   * 并发增量中的更新和删除受 `(startSnapGen, startSeq)` 与 `deletedSeq` 墓碑保护，绝不被旧响应覆盖或复活。
   */
  async #supplementDirectory(
    core: ProjectedLocalCore,
    session: CoreRpcSession,
    startSnapGen: number,
    startSeq: number,
    signal: AbortSignal | undefined,
    rethrowFatal: boolean,
  ): Promise<void> {
    const callStartedAt = this.#now();
    try {
      const reply = await readSessionDirectory(session, {
        finished: true,
        timeoutMs: this.#supplementaryTimeoutMs,
        ...(signal && { signal }),
      });
      if (
        this.#closed ||
        this.#cores.get(core.path) !== core ||
        core.snapshotGeneration !== startSnapGen ||
        this.#manager.getOpenSession(core.path) !== session
      ) {
        return;
      }

      const parsed = coreDirectoryReplySchema.safeParse(reply);
      if (!parsed.success) return;

      if (!core.pendingMachineVerify) {
        this.#snapshotOnlineMachineTerminals(core);
      }
      const nextMachines = parseMachines(parsed.data.machines);
      let machinesChanged = false;
      if (this.#hostSyncListeners.size > 0) {
        // 挂载了机器目标投影器时统一走永久身份校验与状态机，避免裸覆写绕过校验。
        this.#emitHostSync({
          path: core.path,
          coreId: core.coreId,
          reason: "resync",
          fallbackMachines: nextMachines,
        });
      } else {
        machinesChanged = JSON.stringify(core.machines) !== JSON.stringify(nextMachines);
        if (machinesChanged) {
          core.machines = nextMachines;
        }
      }

      let terminalsChanged = false;
      const seenAddresses = new Set<string>();
      for (const raw of parseRawTerminals(parsed.data.terminals ?? [])) {
        if (this.#isBlockedAddress(core, raw.address)) continue;
        seenAddresses.add(raw.address);
        // 防复活：查询发出之后若收到 removed 事件，绝不能被迟到的补读复活。
        const removedAt = core.deletedSeq.get(raw.address);
        if (removedAt !== undefined && removedAt > startSeq) continue;

        const existing = core.terminals.get(raw.address);
        // 防覆盖：查询发出之后若收到更新事件，保留较新的事件事实，绝不被旧补读覆盖。
        if (existing && existing.seq > startSeq) continue;

        const merged = mergeRawTerminal(existing?.raw, raw);
        if (
          !existing ||
          !sameProjectedTerminal(
            projectTerminal(existing.raw, existing.raw.address, this.#resolveProgram),
            projectTerminal(merged, merged.address, this.#resolveProgram),
          )
        ) {
          terminalsChanged = true;
        }
        core.terminals.set(raw.address, { raw: merged, seq: existing?.seq ?? startSeq });
      }

      // 清理在全量补读结果中已消失且 seq <= startSeq 的旧终端（机器目标恢复后收敛已退出/删除终端），
      // 查询发出后由实时事件新建/更新的条目（seq > startSeq）不受影响。
      for (const [address, existing] of core.terminals.entries()) {
        if (seenAddresses.has(address)) continue;
        if (existing.seq > startSeq) continue;
        core.terminals.delete(address);
        terminalsChanged = true;
      }

      const wasDegraded = core.status.freshness !== "fresh";
      const syncedAt = this.#now();
      this.#suppressStatusEmit = true;
      try {
        const updatedStatus = this.#manager.updateProjectionFreshness(core.path, "fresh", {
          syncedAt,
          errorStage: null,
          errorCode: null,
        });
        if (updatedStatus) core.status = updatedStatus;
      } finally {
        this.#suppressStatusEmit = false;
      }

      if (machinesChanged || terminalsChanged) {
        this.#emitSnapshot("resync");
        this.#emitDelta(core, "snapshot");
        if (machinesChanged) {
          this.#emitMachineDocsInvalidated(core, "resync");
        }
      } else if (wasDegraded) {
        this.#emitStatus();
      }
    } catch (error) {
      if (signal?.aborted) {
        if (rethrowFatal) throw error;
        return;
      }
      if (
        this.#closed ||
        this.#cores.get(core.path) !== core ||
        core.snapshotGeneration !== startSnapGen
      ) {
        return;
      }

      const transient = isCoreRpcTimeout(error) || error instanceof CoreRpcError;
      if (transient && session.state === "open") {
        const durationMs =
          error instanceof CoreSessionError && error.durationMs !== undefined
            ? error.durationMs
            : this.#now() - callStartedAt;
        const code =
          error instanceof CoreSessionError
            ? error.code
            : typeof error.kind === "string"
              ? error.kind
              : "rpc_error";
        this.#emitDiagnostic({
          kind: "degraded",
          scope: "local_core",
          stage: "rpc",
          code,
          outcome: "stale",
          sockets: [core.path],
          durationMs,
          generation: session.generation,
        });
        const alive = await this.#verifySessionAlive(session, callStartedAt, signal);
        if (
          alive &&
          session.state === "open" &&
          this.#manager.getOpenSession(core.path) === session
        ) {
          const updated = this.#manager.updateProjectionFreshness(core.path, "stale", {
            errorStage: error instanceof CoreSessionError ? error.stage : "rpc",
            errorCode: code,
          });
          if (updated) core.status = updated;
          return;
        }
      }

      if (rethrowFatal) throw error;
    }
  }

  /**
   * 单终端按需补读（`terminal.get`），严格按 `(startSnapGen, startSeq)` 与 `deletedSeq` 防止旧查询覆盖并发更新或复活删除。
   */
  async #supplementTerminal(
    core: ProjectedLocalCore,
    session: CoreRpcSession,
    address: string,
    startSnapGen: number,
    startSeq: number,
  ): Promise<void> {
    try {
      const rawReply = await readSessionTerminal(session, address);
      if (
        this.#closed ||
        this.#cores.get(core.path) !== core ||
        core.snapshotGeneration !== startSnapGen ||
        this.#manager.getOpenSession(core.path) !== session
      ) {
        return;
      }

      // 删除墓碑检查：查询期间已收到 removed 事件，绝不复活。
      const removedAt = core.deletedSeq.get(address);
      if (removedAt !== undefined && removedAt > startSeq) return;

      const existing = core.terminals.get(address);
      // 并发更新保护：查询期间若已有更新事件落地，绝不用旧查询结果覆盖。
      if (existing && existing.seq > startSeq) return;

      if (rawReply === undefined) {
        if (existing) {
          core.terminals.delete(address);
          this.#emitTerminalRemove(core, address);
          this.#emitDelta(core, "event", address, "removed");
        }
        return;
      }

      const parsed = coreRawTerminalSchema.safeParse(rawReply);
      if (!parsed.success) return;
      const merged = mergeRawTerminal(existing?.raw, parsed.data);
      core.terminals.set(address, { raw: merged, seq: existing?.seq ?? startSeq });
      this.#emitTerminalUpsert(core, merged);
      this.#emitDelta(core, "event", address, "supplement");
    } catch {
      // 单终端按需补读失败不破坏主事件流。
    }
  }

  async #verifySessionAlive(
    session: CoreRpcSession,
    sinceAt: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (session.lastActivityAt > sinceAt && session.state === "open") return true;
    try {
      await session.probeNow("manual", signal);
      return session.state === "open";
    } catch {
      return false;
    }
  }

  #isBlockedAddress(core: ProjectedLocalCore, fullAddress: string): boolean {
    const slash = fullAddress.indexOf("/");
    if (slash <= 0) return false;
    return core.blockedMachineNames.has(fullAddress.slice(0, slash));
  }

  #snapshotOnlineMachineTerminals(
    core: ProjectedLocalCore,
    blockedNames: ReadonlySet<string> = core.blockedMachineNames,
    statuses: ReadonlyMap<string, MachineTargetStatus> = core.machineStatuses,
  ): void {
    for (const machine of core.machines) {
      if (!machine.name || machine.name.includes("/")) continue;
      if (blockedNames.has(machine.name)) continue;
      const status = statuses.get(machine.id);
      if (status?.state === "identity_mismatch" || machine.state !== "connected") continue;
      const prefix = `${machine.name}/`;
      const current: CoreRawTerminal[] = [];
      for (const { raw } of core.terminals.values()) {
        if (!raw.address.startsWith(prefix)) continue;
        current.push(raw);
      }
      if (current.length > 0) {
        core.staleMachineTerminals.set(machine.id, current);
      }
    }
  }

  #collectViewTerminals(core: ProjectedLocalCore): CoreRawTerminal[] {
    const result: CoreRawTerminal[] = [];
    const seen = new Set<string>();
    for (const { raw } of core.terminals.values()) {
      if (this.#isBlockedAddress(core, raw.address)) continue;
      result.push(raw);
      seen.add(raw.address);
    }
    for (const machine of core.machines) {
      if (!machine.name || machine.name.includes("/")) continue;
      const status = core.machineStatuses.get(machine.id);
      const offline =
        core.blockedMachineNames.has(machine.name) ||
        status?.state === "identity_mismatch" ||
        machine.state !== "connected";
      if (!offline) continue;
      const prefix = `${machine.name}/`;
      const cached = core.staleMachineTerminals.get(machine.id);
      if (!cached) continue;
      for (const raw of cached) {
        const localAddr = raw.address.includes("/")
          ? raw.address.slice(raw.address.indexOf("/") + 1)
          : raw.address;
        const fullAddress = `${prefix}${localAddr}`;
        if (seen.has(fullAddress)) continue;
        seen.add(fullAddress);
        result.push({ ...raw, address: fullAddress });
      }
    }
    return result;
  }

  #emitHostSync(event: HostSyncTriggerEvent): void {
    for (const listener of this.#hostSyncListeners) {
      listener(event);
    }
  }

  #resolveTarget(
    core: ProjectedLocalCore,
    fullAddress: string,
  ): { coreId: string; localAddress: string } | undefined {
    const slash = fullAddress.indexOf("/");
    if (slash < 0) return { coreId: core.coreId, localAddress: fullAddress };
    const machineName = fullAddress.slice(0, slash);
    if (core.blockedMachineNames.has(machineName)) return undefined;
    const localAddress = fullAddress.slice(slash + 1);
    const machine = core.machines.find((candidate) => candidate.name === machineName);
    if (!machine || !localAddress) return undefined;
    if (core.machineStatuses.get(machine.id)?.state === "identity_mismatch") return undefined;
    return { coreId: machine.id, localAddress };
  }

  #emitTerminalUpsert(core: ProjectedLocalCore, raw: CoreRawTerminal): void {
    const resolved = this.#resolveTarget(core, raw.address);
    if (!resolved) return;
    this.#revision += 1;
    const event: EnvironmentStreamEvent = {
      kind: "delta",
      revision: this.#revision,
      generation: this.#generation,
      coreId: resolved.coreId,
      upserts: [projectTerminal(raw, resolved.localAddress, this.#resolveProgram)],
    };
    this.#broadcastStream(event);
  }

  #emitTerminalRemove(core: ProjectedLocalCore, fullAddress: string): void {
    const resolved = this.#resolveTarget(core, fullAddress);
    if (!resolved) return;
    this.#revision += 1;
    const event: EnvironmentStreamEvent = {
      kind: "delta",
      revision: this.#revision,
      generation: this.#generation,
      coreId: resolved.coreId,
      removes: [resolved.localAddress],
    };
    this.#broadcastStream(event);
  }

  #emitSnapshot(reason: EnvironmentSnapshotReason): void {
    this.#revision += 1;
    const { directory, localCore, machines } = this.#buildDirectory();
    const event: EnvironmentStreamEvent = {
      kind: "snapshot",
      revision: this.#revision,
      generation: this.#generation,
      reason,
      directory,
      localCore,
      machines,
    };
    this.#broadcastStream(event);
  }

  #emitStatus(): void {
    const readyCores = [...this.#cores.values()].filter((core) => core.ready);
    if (readyCores.length === 0) return;
    this.#revision += 1;
    const { localCore, machines } = this.#buildDirectory();
    const event: EnvironmentStreamEvent = {
      kind: "status",
      revision: this.#revision,
      generation: this.#generation,
      localCore,
      freshness: localCore.freshness,
      machines,
    };
    this.#broadcastStream(event);
  }

  #broadcastStream(event: EnvironmentStreamEvent): void {
    for (const listener of this.#streamListeners) {
      listener(event);
    }
  }

  #emitDelta(
    core: ProjectedLocalCore,
    origin: EnvironmentDeltaOrigin,
    changedAddress?: string,
    eventType?: string,
  ): void {
    if (this.#deltaListeners.size === 0) return;
    const terminals = new Map<string, CoreRawTerminal>();
    for (const [address, entry] of core.terminals) {
      if (this.#isBlockedAddress(core, address)) continue;
      terminals.set(address, entry.raw);
    }
    const delta: EnvironmentTerminalDelta = {
      coreId: core.coreId,
      coreName: core.coreName,
      origin,
      generation: core.sessionGeneration,
      seq: core.seq,
      terminals,
      machines: [...core.machines],
      ...(changedAddress !== undefined && { changedAddress }),
      ...(eventType !== undefined && { eventType }),
    };
    for (const listener of this.#deltaListeners) {
      listener(delta);
    }
  }

  #emitCoreRemoved(core: ProjectedLocalCore): void {
    if (this.#deltaListeners.size === 0) return;
    const delta: EnvironmentTerminalDelta = {
      coreId: core.coreId,
      coreName: core.coreName,
      origin: "snapshot",
      generation: core.sessionGeneration,
      seq: core.seq,
      terminals: new Map(),
      machines: [],
      removed: true,
    };
    for (const listener of this.#deltaListeners) {
      listener(delta);
    }
  }

  #emitCoreAndMachineDocsInvalidated(
    core: ProjectedLocalCore,
    reason: DocInvalidatedEvent["reason"],
  ): void {
    this.#emitDocInvalidated({
      coreId: core.coreId,
      docName: "herdr-app",
      reason,
    });
    this.#emitMachineDocsInvalidated(core, reason);
  }

  #emitMachineDocsInvalidated(
    core: ProjectedLocalCore,
    reason: DocInvalidatedEvent["reason"],
  ): void {
    // 刚收到 missed 正在核对永久身份期间暂不发机器布局失效，待 updateMachines 验明身份后再按结果触发。
    if (core.pendingMachineVerify) return;
    const notified = new Set<string>([core.coreId]);
    for (const machine of core.machines) {
      if (machine.state !== "connected" || !machine.name || machine.name.includes("/")) continue;
      if (
        core.blockedMachineNames.has(machine.name) ||
        core.machineStatuses.get(machine.id)?.state === "identity_mismatch"
      ) {
        continue;
      }
      if (notified.has(machine.id)) continue;
      notified.add(machine.id);
      this.#emitDocInvalidated({
        coreId: machine.id,
        docName: "herdr-app",
        reason,
      });
    }
  }

  #emitDocInvalidated(event: DocInvalidatedEvent): void {
    for (const listener of this.#docListeners) {
      listener(event);
    }
  }

  #emitDiagnostic(event: CoreLogRecordInput): void {
    this.#onDiagnostic?.(event);
  }

  #buildDirectory(): {
    directory: EnvironmentDirectory;
    localCore: LocalCoreStatus;
    machines: MachineTargetStatus[];
  } {
    const cores: ProjectedCoreDirectory[] = [];
    const seen = new Set<string>();
    const localStatuses: LocalCoreStatus[] = [];

    for (const core of this.#cores.values()) {
      if (!core.ready || seen.has(core.coreId)) continue;
      seen.add(core.coreId);
      const status = this.#manager.status(core.path) ?? core.status;
      localStatuses.push(status);
      const localTerminals: ProjectedTerminal[] = [];
      for (const { raw } of core.terminals.values()) {
        if (raw.address.includes("/")) continue;
        localTerminals.push(projectTerminal(raw, raw.address, this.#resolveProgram));
      }
      cores.push({
        coreId: core.coreId,
        name: coreDisplayName(core.path),
        freshness: status.freshness,
        terminals: localTerminals,
      });
    }

    type MachineCandidate = {
      order: number;
      sourceCoreId: string;
      machine: CoreMachine;
      status: MachineTargetStatus | undefined;
      terminals: ProjectedTerminal[];
      freshness: DirectoryFreshness;
    };
    const candidates: MachineCandidate[] = [];
    let order = 0;
    for (const core of this.#cores.values()) {
      if (!core.ready) continue;
      const hostStatus = this.#manager.status(core.path) ?? core.status;
      for (const machine of core.machines) {
        if (!machine.name || machine.name.includes("/")) continue;
        const prefix = `${machine.name}/`;
        const customStatus = core.machineStatuses.get(machine.id);
        const identityMismatch =
          customStatus?.state === "identity_mismatch" || core.blockedMachineNames.has(machine.name);
        const isConnected = !identityMismatch && machine.state === "connected";

        const machineTerminals: ProjectedTerminal[] = [];
        if (isConnected && !core.pendingMachineVerify) {
          const liveRaw: CoreRawTerminal[] = [];
          for (const { raw } of core.terminals.values()) {
            if (!raw.address.startsWith(prefix)) continue;
            liveRaw.push(raw);
            machineTerminals.push(
              projectTerminal(raw, raw.address.slice(prefix.length), this.#resolveProgram),
            );
          }
          if (liveRaw.length > 0) {
            core.staleMachineTerminals.set(machine.id, liveRaw);
          }
        } else {
          // 断线、身份失配或 missed 后等待永久身份核对期间，保留上次合法快照，绝不混入未验身份的同名终端。
          const cached = core.staleMachineTerminals.get(machine.id) ?? [];
          for (const raw of cached) {
            const localAddr = raw.address.includes("/")
              ? raw.address.slice(raw.address.indexOf("/") + 1)
              : raw.address;
            machineTerminals.push(projectTerminal(raw, localAddr, this.#resolveProgram));
          }
        }
        const effectiveFreshness: DirectoryFreshness =
          customStatus?.freshness ?? (isConnected ? hostStatus.freshness : "stale");
        candidates.push({
          order: order++,
          sourceCoreId: core.coreId,
          machine,
          status: customStatus,
          terminals: machineTerminals,
          freshness: effectiveFreshness,
        });
      }
    }

    const rank = (candidate: MachineCandidate) =>
      (candidate.status?.state === "identity_mismatch"
        ? 4
        : candidate.machine.state === "connected"
          ? 0
          : 2) + (candidate.terminals.length ? 0 : 1);
    const chosen = new Map<string, MachineCandidate>();
    for (const candidate of candidates) {
      const current = chosen.get(candidate.machine.id);
      if (!current || rank(candidate) < rank(current)) chosen.set(candidate.machine.id, candidate);
    }

    const machines: MachineTargetStatus[] = [];
    for (const candidate of [...chosen.values()].sort((a, b) => a.order - b.order)) {
      if (seen.has(candidate.machine.id)) continue;
      seen.add(candidate.machine.id);
      const normalizedState =
        candidate.status?.state ?? normalizeMachineTargetState(candidate.machine.state);
      const rawState = candidate.status?.rawState ?? candidate.machine.state;
      const reportedState =
        normalizedState === "identity_mismatch" ? "identity_mismatch" : candidate.machine.state;
      cores.push({
        coreId: candidate.machine.id,
        name: candidate.machine.name,
        freshness: candidate.freshness,
        machine: {
          id: candidate.machine.id,
          name: candidate.machine.name,
          state: reportedState,
          ...(rawState && { rawState }),
          since: candidate.status?.since ?? candidate.machine.since_ms,
          why: candidate.status?.why ?? candidate.machine.why,
          host: candidate.status?.host ?? candidate.machine.host,
          version: candidate.status?.version ?? candidate.machine.version,
          ...(candidate.status?.generation !== undefined && {
            generation: candidate.status.generation,
          }),
          ...(candidate.status?.lastSyncedAt !== undefined && {
            lastSyncedAt: candidate.status.lastSyncedAt,
          }),
          ...(candidate.status?.expectedId !== undefined && {
            expectedId: candidate.status.expectedId,
          }),
          ...(candidate.status?.actualId !== undefined && {
            actualId: candidate.status.actualId,
          }),
        },
        terminals: candidate.terminals,
      });
      machines.push(
        candidate.status ?? {
          id: candidate.machine.id,
          name: candidate.machine.name,
          sourceCoreId: candidate.sourceCoreId,
          state: normalizedState,
          rawState,
          freshness: candidate.freshness,
          since: candidate.machine.since_ms,
          why: candidate.machine.why,
          host: candidate.machine.host,
          version: candidate.machine.version,
        },
      );
    }

    const aggregated = aggregateLocalStatus(localStatuses, this.#generation);
    return {
      localCore: aggregated,
      machines,
      directory: {
        environmentId: this.#environmentId,
        name: this.#environmentName(),
        freshness: aggregated.freshness,
        coreStatus: aggregated,
        cores,
      },
    };
  }
}

function aggregateLocalStatus(
  statuses: readonly LocalCoreStatus[],
  generation: number,
): LocalCoreStatus {
  if (statuses.length === 0) {
    return {
      state: "connecting",
      generation,
      freshness: "syncing",
      lastSyncedAt: null,
    };
  }
  const unreachable = statuses.find((status) => status.state === "unreachable");
  const reconnecting = statuses.find((status) => status.state === "reconnecting");
  const stale = statuses.find((status) => status.freshness === "stale");
  const syncing = statuses.find((status) => status.freshness === "syncing");
  const primary = unreachable ?? reconnecting ?? stale ?? syncing ?? statuses[0]!;
  const freshness: DirectoryFreshness = stale ? "stale" : syncing ? "syncing" : "fresh";
  return {
    ...primary,
    freshness,
  };
}
