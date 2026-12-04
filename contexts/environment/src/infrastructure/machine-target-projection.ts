import {
  CoreRpcError,
  CoreSessionError,
  DEFAULT_RPC_TIMEOUT_MS,
  readSessionMachines,
  type CoreRpcSession,
} from "@sigo/hc-rpc";
import { z } from "zod";

import {
  coreMachineSchema,
  normalizeMachineTargetState,
  type CoreMachine,
  type DirectoryFreshness,
  type MachineTargetConnectionState,
  type MachineTargetStatus,
} from "../contract.ts";
import type { CoreLogRecordInput } from "./core-log.ts";
import type { EnvironmentProjection } from "./environment-projection.ts";
import type { LocalCoreSessionManager } from "./local-core-manager.ts";

/** 低频复核机器目标状态的默认周期（毫秒）：仅在宿主 core 会话打开时运行。 */
export const DEFAULT_MACHINE_RECHECK_MS = 30_000;

export type MachineSyncReason =
  | "initial"
  | "reconnect"
  | "missed"
  | "resync"
  | "recheck"
  | "event"
  | "refresh";

export interface MachineIdentityMismatchEvent {
  readonly path: string;
  readonly sourceCoreId: string;
  readonly machineName: string;
  readonly expectedId: string;
  readonly actualId: string;
  readonly at: number;
}

export interface MachineTargetProjectionOptions {
  manager: LocalCoreSessionManager;
  projection: EnvironmentProjection;
  /** 低频复核周期（毫秒），默认 30000；设为 0 关闭定时复核。可由 `SIGO_MACHINE_RECHECK_MS` 覆盖。 */
  recheckIntervalMs?: number;
  /** 单次 `machine.list` RPC 超时（毫秒），默认 3000。 */
  rpcTimeoutMs?: number;
  now?: () => number;
  onDiagnostic?: (event: CoreLogRecordInput) => void;
  onIdentityMismatch?: (event: MachineIdentityMismatchEvent) => void;
}

const machineListObjectSchema = z.object({
  machines: z.array(z.unknown()),
});

interface TrackedMachine {
  readonly id: string;
  name: string;
  state: MachineTargetConnectionState;
  rawState: string;
  freshness: DirectoryFreshness;
  since: number | null;
  why: string | null;
  host: string | null;
  version: string | null;
  generation: number;
  lastSyncedAt: number | null;
  identityLocked: boolean;
  expectedId: string | undefined;
  actualId: string | undefined;
  lastMachine: CoreMachine;
  /** 同一永久 id 的全部合法入口（按发现顺序），供目录投影结合终端数择优归并。 */
  entries: CoreMachine[];
}

interface HostSchedule {
  readonly path: string;
  coreId: string;
  sessionGeneration: number;
  supportsMachineList: boolean;
  inflight: Promise<void> | undefined;
  queuedReason: MachineSyncReason | undefined;
  recheckTimer: ReturnType<typeof setInterval> | undefined;
  /** 本宿主 core 上已确认过的 `machine.name -> permanentId` 永久身份绑定。 */
  nameBindings: Map<string, string>;
  /** 按永久 `machine.id` 索引的受管机器目标状态。 */
  trackedById: Map<string, TrackedMachine>;
  /** 发生永久身份失配而被拦截的 `machine.name` 集合（禁止混入旧目标目录与事件）。 */
  blockedNames: Set<string>;
}

function readEnvNonNegativeInt(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.floor(parsed);
}

function parseMachineListReply(reply: unknown): CoreMachine[] | undefined {
  const rawItems = Array.isArray(reply)
    ? reply
    : machineListObjectSchema.safeParse(reply).data?.machines;
  if (!rawItems) return undefined;
  const parsed: CoreMachine[] = [];
  for (const item of rawItems) {
    const result = coreMachineSchema.safeParse(item);
    if (result.success) parsed.push(result.data);
  }
  return parsed;
}

function isUnsupportedMachineListError(error: unknown): boolean {
  if (error instanceof CoreRpcError) {
    return (
      error.kind === "method_not_found" ||
      error.kind === "unknown_method" ||
      error.kind === "unsupported"
    );
  }
  return (
    error instanceof CoreSessionError && error.stage === "rpc" && error.code === "protocol_error"
  );
}

function toMachineStatus(sourceCoreId: string, record: TrackedMachine): MachineTargetStatus {
  return {
    id: record.id,
    name: record.name,
    sourceCoreId,
    state: record.state,
    rawState: record.rawState,
    freshness: record.freshness,
    since: record.since,
    why: record.why,
    host: record.host,
    version: record.version,
    generation: record.generation,
    lastSyncedAt: record.lastSyncedAt,
    ...(record.expectedId !== undefined && { expectedId: record.expectedId }),
    ...(record.actualId !== undefined && { actualId: record.actualId }),
  };
}

function toProjectedCoreMachine(record: TrackedMachine): CoreMachine {
  return {
    ...record.lastMachine,
    id: record.id,
    name: record.name,
    state: record.identityLocked ? "identity_mismatch" : record.rawState,
    since_ms: record.since,
    why: record.why,
    host: record.host,
    version: record.version,
  };
}

/**
 * 机器目标共享调度与永久身份校验投影（SIGO-259）：
 * - 通过宿主本机 core 的共享 `CoreRpcSession` 统一调度 `machine.list`（初始化、重同步、`missed`、
 *   恢复与低频复核共享同一在途合并调度器）。
 * - 严格维护每台机器目标的独立连接态、新鲜度与恢复代次，单目标故障绝不污染宿主本机 core 或其他正常目标。
 * - 按 `(宿主 core, machine.name)` 核对永久 `machine.id`：同址/同名返回不同永久身份时，
 *   立即将旧目标锁定为 `identity_mismatch` 并阻断该前缀事件与终端路由，绝不绑定到同址新 core。
 */
export class MachineTargetProjection {
  readonly #manager: LocalCoreSessionManager;
  readonly #projection: EnvironmentProjection;
  readonly #recheckIntervalMs: number;
  readonly #rpcTimeoutMs: number;
  readonly #now: () => number;
  readonly #onDiagnostic: ((event: CoreLogRecordInput) => void) | undefined;
  readonly #onIdentityMismatch: ((event: MachineIdentityMismatchEvent) => void) | undefined;
  readonly #hosts = new Map<string, HostSchedule>();
  readonly #unwatchStatus: () => void;
  readonly #unwatchHostSync: () => void;

  #closed = false;

  constructor(options: MachineTargetProjectionOptions) {
    this.#manager = options.manager;
    this.#projection = options.projection;
    this.#recheckIntervalMs =
      options.recheckIntervalMs ??
      readEnvNonNegativeInt("SIGO_MACHINE_RECHECK_MS") ??
      DEFAULT_MACHINE_RECHECK_MS;
    this.#rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.#now = options.now ?? Date.now;
    this.#onDiagnostic = options.onDiagnostic;
    this.#onIdentityMismatch = options.onIdentityMismatch;

    this.#unwatchStatus = this.#manager.onStatusChanged((event) => {
      if (this.#closed) return;
      const host = this.#hosts.get(event.path);
      if (!host) return;
      if (event.status.state !== "connected") {
        this.#stopRecheckTimer(host);
      } else {
        this.#ensureRecheckTimer(host);
      }
    });

    this.#unwatchHostSync = this.#projection.onHostSync((event) => {
      if (this.#closed) return;
      if (event.fallbackMachines) {
        this.reconcileFallback(event.path, event.coreId, event.fallbackMachines);
        return;
      }
      void this.syncHost(event.path, event.reason).catch(() => {
        // 调度内部已按单目标/机器列表非致命降级处理。
      });
    });
  }

  /** 对指定宿主本机 core 调度一次 `machine.list`（同宿主在途合并，避免并发洪峰）。 */
  async syncHost(
    path: string,
    reason: MachineSyncReason,
    signal?: AbortSignal,
  ): Promise<readonly MachineTargetStatus[]> {
    if (this.#closed) return [];
    const session = this.#manager.getOpenSession(path);
    if (!session) return [];

    const host = this.#ensureHost(path, session);
    if (!host.supportsMachineList && reason !== "refresh") {
      return this.statusesForHost(path);
    }

    if (host.inflight) {
      // 在途合并：记住一次待补跑原因，等当前请求完成后再对齐一次最新状态。
      host.queuedReason = reason;
      await host.inflight;
      return this.statusesForHost(path);
    }

    const run = this.#executeSync(host, session, reason, signal);
    host.inflight = run;
    try {
      await run;
    } finally {
      if (host.inflight === run) host.inflight = undefined;
    }

    if (!this.#closed && host.queuedReason && this.#hosts.get(path) === host) {
      const nextReason = host.queuedReason;
      host.queuedReason = undefined;
      if (this.#manager.getOpenSession(path) === session && session.state === "open") {
        await this.syncHost(path, nextReason, signal);
      }
    }
    return this.statusesForHost(path);
  }

  /**
   * 兼容不支持 `machine.list` 的旧版 core 或 `terminal.list` 补读结果：
   * 经过同一套永久身份校验与单目标状态机合入共享投影。
   */
  reconcileFallback(
    path: string,
    localCoreId: string,
    machines: readonly CoreMachine[],
  ): readonly MachineTargetStatus[] {
    if (this.#closed) return [];
    const session = this.#manager.getOpenSession(path);
    const host = this.#ensureHostById(path, localCoreId, session?.generation ?? 0);
    return this.#reconcile(host, machines, "resync");
  }

  /** 读取某个宿主 core 当前投影出的全部机器目标状态。 */
  statusesForHost(path: string): MachineTargetStatus[] {
    const host = this.#hosts.get(path);
    if (!host) return [];
    return [...host.trackedById.values()].map((record) => toMachineStatus(host.coreId, record));
  }

  /** 读取全部宿主 core 当前投影出的机器目标状态。 */
  allStatuses(): MachineTargetStatus[] {
    const result: MachineTargetStatus[] = [];
    for (const host of this.#hosts.values()) {
      for (const record of host.trackedById.values()) {
        result.push(toMachineStatus(host.coreId, record));
      }
    }
    return result;
  }

  /** 清空全部宿主调度、定时器与身份绑定（切换 core 选择时调用）。 */
  reset(): void {
    for (const host of this.#hosts.values()) {
      this.#stopRecheckTimer(host);
    }
    this.#hosts.clear();
  }

  /** 停止调度器并释放全部监听器与定时器。 */
  close(): void {
    this.#closed = true;
    this.#unwatchStatus();
    this.#unwatchHostSync();
    this.reset();
  }

  #ensureHost(path: string, session: CoreRpcSession): HostSchedule {
    const existing = this.#hosts.get(path);
    if (existing) {
      if (existing.coreId !== session.coreId) {
        // 宿主本机 core 换了永久身份（显式重置后）：重新建表。
        this.#stopRecheckTimer(existing);
        this.#hosts.delete(path);
      } else {
        if (existing.sessionGeneration !== session.generation) {
          existing.sessionGeneration = session.generation;
          existing.supportsMachineList = true;
        }
        this.#ensureRecheckTimer(existing);
        return existing;
      }
    }
    const created: HostSchedule = {
      path,
      coreId: session.coreId,
      sessionGeneration: session.generation,
      supportsMachineList: true,
      inflight: undefined,
      queuedReason: undefined,
      recheckTimer: undefined,
      nameBindings: new Map(),
      trackedById: new Map(),
      blockedNames: new Set(),
    };
    this.#hosts.set(path, created);
    this.#ensureRecheckTimer(created);
    return created;
  }

  #ensureHostById(path: string, coreId: string, sessionGeneration: number): HostSchedule {
    const existing = this.#hosts.get(path);
    if (existing && existing.coreId === coreId) {
      return existing;
    }
    if (existing) {
      this.#stopRecheckTimer(existing);
    }
    const created: HostSchedule = {
      path,
      coreId,
      sessionGeneration,
      supportsMachineList: true,
      inflight: undefined,
      queuedReason: undefined,
      recheckTimer: undefined,
      nameBindings: new Map(),
      trackedById: new Map(),
      blockedNames: new Set(),
    };
    this.#hosts.set(path, created);
    return created;
  }

  #ensureRecheckTimer(host: HostSchedule): void {
    if (this.#closed || this.#recheckIntervalMs <= 0 || host.recheckTimer) return;
    host.recheckTimer = setInterval(() => {
      if (this.#closed || this.#hosts.get(host.path) !== host) return;
      const open = this.#manager.getOpenSession(host.path);
      if (!open || open.state !== "open" || !host.supportsMachineList) return;
      void this.syncHost(host.path, "recheck").catch(() => undefined);
    }, this.#recheckIntervalMs);
  }

  #stopRecheckTimer(host: HostSchedule): void {
    if (host.recheckTimer) {
      clearInterval(host.recheckTimer);
      host.recheckTimer = undefined;
    }
  }

  async #executeSync(
    host: HostSchedule,
    session: CoreRpcSession,
    reason: MachineSyncReason,
    signal?: AbortSignal,
  ): Promise<void> {
    const startedAt = this.#now();
    try {
      const reply = await readSessionMachines(session, {
        timeoutMs: this.#rpcTimeoutMs,
        ...(signal && { signal }),
      });
      if (
        this.#closed ||
        this.#hosts.get(host.path) !== host ||
        this.#manager.getOpenSession(host.path) !== session ||
        session.state !== "open"
      ) {
        return;
      }
      const machines = parseMachineListReply(reply);
      if (!machines) return;
      this.#reconcile(host, machines, reason);
    } catch (error) {
      if (signal?.aborted || this.#closed || this.#hosts.get(host.path) !== host) return;
      if (isUnsupportedMachineListError(error)) {
        host.supportsMachineList = false;
        return;
      }
      // `machine.list` 单次失败绝不把宿主本机 core 标为失联，仅把受管机器目标标为目录待同步（stale）。
      if (session.state === "open") {
        const durationMs =
          error instanceof CoreSessionError && error.durationMs !== undefined
            ? error.durationMs
            : this.#now() - startedAt;
        const code =
          error instanceof CoreSessionError
            ? error.code
            : error instanceof CoreRpcError && typeof error.kind === "string"
              ? error.kind
              : "machine_list_failed";
        this.#onDiagnostic?.({
          kind: "degraded",
          scope: "machine_target",
          stage: "rpc",
          code,
          outcome: "stale",
          sockets: [host.path],
          durationMs,
          generation: session.generation,
        });
        this.#markAllMachinesStale(host);
      }
    }
  }

  #markAllMachinesStale(host: HostSchedule): void {
    if (host.trackedById.size === 0) return;
    let changed = false;
    for (const record of host.trackedById.values()) {
      if (record.freshness !== "stale") {
        record.freshness = "stale";
        changed = true;
      }
    }
    if (changed) {
      this.#pushToProjection(host, []);
    }
  }

  #reconcile(
    host: HostSchedule,
    incoming: readonly CoreMachine[],
    reason: MachineSyncReason,
  ): MachineTargetStatus[] {
    const now = this.#now();
    const valid = incoming.filter(
      (machine) => machine.name.length > 0 && !machine.name.includes("/"),
    );

    // 同一永久 id 经多条入口发现时先选出代表入口（connected 优先于非 connected）。
    const groupedById = new Map<string, CoreMachine[]>();
    const mismatchedNames = new Set<string>();
    const mismatchEvents: MachineIdentityMismatchEvent[] = [];

    for (const machine of valid) {
      const boundId = host.nameBindings.get(machine.name);
      if (boundId !== undefined && boundId !== machine.id) {
        // 永久身份校验失败：同址/同名机器目标返回了不同的永久 id，拒绝把旧目标绑定到新 core。
        mismatchedNames.add(machine.name);
        host.blockedNames.add(machine.name);
        const existing = host.trackedById.get(boundId);
        if (existing) {
          const firstMismatch = !existing.identityLocked || existing.actualId !== machine.id;
          existing.identityLocked = true;
          existing.state = "identity_mismatch";
          existing.rawState = "identity_mismatch";
          existing.freshness = "stale";
          existing.since = existing.since ?? now;
          existing.why =
            "Remote machine permanent identity changed; refused to bind the new core at the same address.";
          existing.expectedId = boundId;
          existing.actualId = machine.id;
          if (firstMismatch) {
            this.#onDiagnostic?.({
              kind: "unreachable",
              scope: "machine_target",
              stage: "identity",
              code: "identity_changed",
              outcome: "identity_changed",
              sockets: [host.path],
              generation: host.sessionGeneration,
            });
            mismatchEvents.push({
              path: host.path,
              sourceCoreId: host.coreId,
              machineName: machine.name,
              expectedId: boundId,
              actualId: machine.id,
              at: now,
            });
          }
        }
        continue;
      }

      const list = groupedById.get(machine.id) ?? [];
      list.push(machine);
      groupedById.set(machine.id, list);
    }

    const recoveredIds: string[] = [];
    const seenIds = new Set<string>();

    for (const [id, entries] of groupedById) {
      seenIds.add(id);
      // 同一永久 id 多入口归并：优先选择 connected 的入口，保留声明顺序。
      const chosen = entries.find((item) => item.state === "connected") ?? entries[0]!;
      for (const entry of entries) {
        host.nameBindings.set(entry.name, id);
        if (!mismatchedNames.has(entry.name)) {
          host.blockedNames.delete(entry.name);
        }
      }

      const normalized = normalizeMachineTargetState(chosen.state);
      const existing = host.trackedById.get(id);

      if (!existing) {
        const record: TrackedMachine = {
          id,
          name: chosen.name,
          state: normalized,
          rawState: chosen.state,
          freshness: normalized === "connected" ? "fresh" : "stale",
          since: normalized === "connected" ? null : (chosen.since_ms ?? now),
          why: chosen.why,
          host: chosen.host,
          version: chosen.version,
          generation: normalized === "connected" ? 1 : 0,
          lastSyncedAt: normalized === "connected" ? now : null,
          identityLocked: false,
          expectedId: undefined,
          actualId: undefined,
          lastMachine: chosen,
          entries: [...entries],
        };
        host.trackedById.set(id, record);
        continue;
      }

      // 若该旧目标的同址入口刚刚发生身份失配且没有其他健康入口，则保持锁定，不得恢复。
      if (existing.identityLocked && mismatchedNames.has(existing.name)) {
        continue;
      }

      const previousState = existing.state;
      const recovered = previousState !== "connected" && normalized === "connected";
      const dropped = previousState === "connected" && normalized !== "connected";

      existing.name = chosen.name;
      existing.state = normalized;
      existing.rawState = chosen.state;
      existing.host = chosen.host;
      existing.version = chosen.version;
      existing.lastMachine = chosen;
      existing.entries = [...entries];
      existing.identityLocked = false;
      existing.expectedId = undefined;
      existing.actualId = undefined;

      if (normalized === "connected") {
        existing.freshness = "fresh";
        existing.since = null;
        existing.why = null;
        existing.lastSyncedAt = now;
        if (recovered) {
          existing.generation += 1;
          recoveredIds.push(id);
          this.#onDiagnostic?.({
            kind: "connected",
            scope: "machine_target",
            stage: "connect",
            code: "ok",
            outcome: "recovered",
            sockets: [host.path],
            generation: host.sessionGeneration,
          });
        }
      } else {
        existing.freshness = "stale";
        existing.since = chosen.since_ms ?? existing.since ?? now;
        existing.why = chosen.why;
        if (dropped) {
          this.#onDiagnostic?.({
            kind: normalized === "reconnecting" ? "reconnecting" : "unreachable",
            scope: "machine_target",
            stage: "close",
            code: chosen.state,
            outcome: normalized === "reconnecting" ? "reconnecting" : "failed",
            sockets: [host.path],
            generation: host.sessionGeneration,
          });
        }
      }
    }

    // 清理已被宿主彻底移除且未处于身份锁定的机器目标；处于身份失配锁定的目标继续保留并明示失配。
    for (const [id, record] of host.trackedById) {
      if (seenIds.has(id) || record.identityLocked) continue;
      host.trackedById.delete(id);
      for (const [name, boundId] of host.nameBindings) {
        if (boundId === id) {
          host.nameBindings.delete(name);
          host.blockedNames.delete(name);
        }
      }
    }

    this.#pushToProjection(host, recoveredIds);

    for (const event of mismatchEvents) {
      this.#onIdentityMismatch?.(event);
    }

    // 机器目标恢复且身份校验通过时，如果触发来源不是已经伴随快照同步的 initial/missed，
    // 请求 EnvironmentProjection 做一次受保护补读以对齐恢复后的最新终端快照。
    if (recoveredIds.length > 0 && reason !== "initial" && reason !== "missed") {
      void this.#projection.syncHostTerminals(host.path).catch(() => undefined);
    }

    return this.statusesForHost(host.path);
  }

  #pushToProjection(host: HostSchedule, recoveredIds: readonly string[]): void {
    const machines: CoreMachine[] = [];
    const statuses = new Map<string, MachineTargetStatus>();
    for (const record of host.trackedById.values()) {
      if (record.identityLocked) {
        machines.push(toProjectedCoreMachine(record));
      } else {
        for (const entry of record.entries) {
          machines.push(entry);
        }
      }
      statuses.set(record.id, toMachineStatus(host.coreId, record));
    }
    this.#projection.updateMachines(host.coreId, machines, statuses, {
      blockedNames: host.blockedNames,
      recoveredIds,
    });
  }
}
