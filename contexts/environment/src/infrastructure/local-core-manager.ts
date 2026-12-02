import {
  computeReconnectDelay,
  CoreIdentityChangedError,
  CoreRpcError,
  CoreRpcSession,
  CoreSessionError,
  DEFAULT_IDLE_HEARTBEAT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_RECONNECT_BASE_DELAY_MS,
  DEFAULT_RECONNECT_JITTER_RATIO,
  DEFAULT_RECONNECT_MAX_DELAY_MS,
  DEFAULT_RPC_TIMEOUT_MS,
  isCoreRpcTimeout,
  readSessionDirectory,
  type CoreHeartbeatEvent,
  type CoreSessionErrorStage,
} from "@sigo/hc-rpc";

import type {
  CorePowerEventKind,
  DirectoryFreshness,
  LocalCoreConnectionState,
  LocalCoreStatus,
} from "../contract.ts";
import type { CoreLogRecordInput } from "./core-log.ts";

export interface CoreIdentityChangedEvent {
  readonly path: string;
  readonly expectedCoreId: string;
  readonly actualCoreId: string | undefined;
  readonly generation: number;
}

export interface LocalCoreSessionOpenedEvent {
  readonly path: string;
  readonly session: CoreRpcSession;
  readonly generation: number;
  readonly recovered: boolean;
  readonly status: LocalCoreStatus;
}

export interface LocalCoreStatusChangedEvent {
  readonly path: string;
  readonly coreId: string | undefined;
  readonly status: LocalCoreStatus;
}

export interface LocalCoreManagerOptions {
  /** 目录读取（`terminal.list`）的单次 RPC 超时，默认沿用 3000ms。 */
  directoryTimeoutMs?: number;
  /** 持续无活动触发独立主动探测的周期（毫秒），默认 15000ms。 */
  idleHeartbeatMs?: number;
  /** 独立主动探测超时（毫秒），默认 2000ms。 */
  probeTimeoutMs?: number;
  /** 重连指数退避基础时长（毫秒），默认 1000ms。 */
  reconnectBaseDelayMs?: number;
  /** 重连指数退避上限（毫秒），默认 30000ms。 */
  reconnectMaxDelayMs?: number;
  /** 重连退避抖动比例（0 ~ 1），默认 0.25。 */
  reconnectJitterRatio?: number;
  /** 可注入随机源（单测用）。 */
  random?: () => number;
  /** 可注入时钟（单测用）。 */
  now?: () => number;
  /** 结构化连接诊断回调（Companion 接到 `CoreLog.record`）。 */
  onDiagnostic?: (event: CoreLogRecordInput) => void;
  /** 重连或探测发现 `core.id` 永久身份变化时的通知回调。 */
  onIdentityChanged?: (event: CoreIdentityChangedEvent) => void;
}

export interface ManagedDirectorySnapshot {
  readonly path: string;
  readonly session: CoreRpcSession;
  readonly coreId: string;
  readonly coreName: string | null;
  readonly directory: unknown;
  readonly status: LocalCoreStatus;
}

interface CachedDirectory {
  readonly coreId: string;
  readonly coreName: string | null;
  readonly directory: unknown;
  readonly syncedAt: number;
}

interface ManagedCoreEntry {
  readonly path: string;
  session: CoreRpcSession | undefined;
  connecting: Promise<CoreRpcSession> | undefined;
  reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  generation: number;
  expectedCoreId: string | undefined;
  identityLocked: boolean;
  hadConnected: boolean;
  state: LocalCoreConnectionState;
  freshness: DirectoryFreshness;
  attempt: number;
  nextRetryAt: number | null;
  lastRecoveredAt: number | null;
  lastDirectoryAll: CachedDirectory | undefined;
  lastDirectoryLive: CachedDirectory | undefined;
  lastProjectedAt: number | null;
  lastErrorStage: CoreSessionErrorStage | null;
  lastErrorCode: string | null;
}

function readEnvPositiveInt(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

/**
 * 本机 core 的长期控制会话与自动恢复状态机（SIGO-256 / SIGO-257）：
 * - 每个本机 core socket 维持一条长期 framed `CoreRpcSession`。
 * - 统一心跳与主动探测状态机（已收敛 SIGO-256 的一次性 `probeCoreAlive` 过渡物）：
 *   单次业务 RPC 超时保留缓存目录并标 `stale`；持续无活动先做独立主动探测，探测失败才确认失联。
 * - 连接关闭立即进入带上限、带随机抖动的指数退避重连，记录 `attempt` 与 `nextRetryAt`。
 * - 系统睡眠期间暂停心跳与退避计时、不计入连续失败；唤醒后立即主动复核并无惩罚恢复。
 * - 重连严格核对 `core.id` 永久身份并推进代次（`generation`），拒绝旧代次的回复与事件。
 */
export class LocalCoreSessionManager {
  readonly #entries = new Map<string, ManagedCoreEntry>();
  readonly #sessionOpenedListeners = new Set<(event: LocalCoreSessionOpenedEvent) => void>();
  readonly #statusChangedListeners = new Set<(event: LocalCoreStatusChangedEvent) => void>();
  readonly #directoryTimeoutMs: number;
  readonly #idleHeartbeatMs: number;
  readonly #probeTimeoutMs: number;
  readonly #reconnectBaseDelayMs: number;
  readonly #reconnectMaxDelayMs: number;
  readonly #reconnectJitterRatio: number;
  readonly #random: (() => number) | undefined;
  readonly #now: () => number;
  readonly #onDiagnostic: ((event: CoreLogRecordInput) => void) | undefined;
  readonly #onIdentityChanged: ((event: CoreIdentityChangedEvent) => void) | undefined;

  #suspended = false;
  #closed = false;

  constructor(options: LocalCoreManagerOptions = {}) {
    this.#directoryTimeoutMs = options.directoryTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.#idleHeartbeatMs =
      options.idleHeartbeatMs ??
      readEnvPositiveInt("SIGO_CORE_IDLE_HEARTBEAT_MS") ??
      DEFAULT_IDLE_HEARTBEAT_MS;
    this.#probeTimeoutMs =
      options.probeTimeoutMs ??
      readEnvPositiveInt("SIGO_CORE_PROBE_TIMEOUT_MS") ??
      DEFAULT_PROBE_TIMEOUT_MS;
    this.#reconnectBaseDelayMs =
      options.reconnectBaseDelayMs ??
      readEnvPositiveInt("SIGO_CORE_RECONNECT_BASE_MS") ??
      DEFAULT_RECONNECT_BASE_DELAY_MS;
    this.#reconnectMaxDelayMs =
      options.reconnectMaxDelayMs ??
      readEnvPositiveInt("SIGO_CORE_RECONNECT_MAX_MS") ??
      DEFAULT_RECONNECT_MAX_DELAY_MS;
    this.#reconnectJitterRatio = options.reconnectJitterRatio ?? DEFAULT_RECONNECT_JITTER_RATIO;
    this.#random = options.random;
    this.#now = options.now ?? Date.now;
    this.#onDiagnostic = options.onDiagnostic;
    this.#onIdentityChanged = options.onIdentityChanged;
  }

  get suspended(): boolean {
    return this.#suspended;
  }

  /** 订阅本机 core 控制会话建立/重连恢复事件（供共享 `EnvironmentProjection` 挂载单条逻辑事件订阅）。 */
  onSessionOpened(listener: (event: LocalCoreSessionOpenedEvent) => void): () => void {
    this.#sessionOpenedListeners.add(listener);
    return () => {
      this.#sessionOpenedListeners.delete(listener);
    };
  }

  /** 订阅本机 core 会话状态与目录新鲜度变化（供共享 `EnvironmentProjection` 推送状态事件）。 */
  onStatusChanged(listener: (event: LocalCoreStatusChangedEvent) => void): () => void {
    this.#statusChangedListeners.add(listener);
    return () => {
      this.#statusChangedListeners.delete(listener);
    };
  }

  /** 确保某个本机 core socket 已建立长期 `CoreRpcSession`（不发起 `terminal.list`）。 */
  async ensureConnected(
    path: string,
    signal?: AbortSignal,
  ): Promise<{ session: CoreRpcSession; status: LocalCoreStatus }> {
    const entry = this.#ensureEntry(path);
    const session = await this.#ensureSession(entry, signal);
    return { session, status: this.#toStatus(entry) };
  }

  /** 读取某个 socket 当前打开着的长期会话（不触发建连）。 */
  getOpenSession(path: string): CoreRpcSession | undefined {
    const entry = this.#entries.get(path);
    return entry?.session && entry.session.state === "open" ? entry.session : undefined;
  }

  /** 按永久 `coreId` 查找已打开的长期会话（用于共享投影寻址，不依赖 `terminal.list` 缓存）。 */
  getOpenSessionByCoreId(
    activePaths: readonly string[],
    coreId: string,
  ): { path: string; session: CoreRpcSession; status: LocalCoreStatus } | undefined {
    const allowed = new Set(activePaths);
    for (const [path, entry] of this.#entries) {
      if (!allowed.has(path)) continue;
      const session = entry.session;
      if (!session || session.state !== "open" || session.coreId !== coreId) continue;
      return { path, session, status: this.#toStatus(entry) };
    }
    return undefined;
  }

  /** 由共享事件投影同步目录新鲜度、最近同步时间与非致命事件流/补读降级状态。 */
  updateProjectionFreshness(
    path: string,
    freshness: DirectoryFreshness,
    options: {
      syncedAt?: number;
      errorStage?: CoreSessionErrorStage | null;
      errorCode?: string | null;
    } = {},
  ): LocalCoreStatus | undefined {
    const entry = this.#entries.get(path);
    if (!entry) return undefined;
    entry.freshness = freshness;
    if (options.syncedAt !== undefined) {
      entry.lastProjectedAt = options.syncedAt;
    }
    if (options.errorStage !== undefined) {
      entry.lastErrorStage = options.errorStage;
    }
    if (options.errorCode !== undefined) {
      entry.lastErrorCode = options.errorCode;
    }
    const status = this.#toStatus(entry);
    this.#emitStatusChanged(entry, status);
    return status;
  }

  /** 读取某个 socket 当前的受管会话状态摘要。 */
  status(path: string): LocalCoreStatus | undefined {
    const entry = this.#entries.get(path);
    return entry ? this.#toStatus(entry) : undefined;
  }

  /** 列出全部受管 socket 的状态摘要。 */
  statuses(): ReadonlyMap<string, LocalCoreStatus> {
    const result = new Map<string, LocalCoreStatus>();
    for (const [path, entry] of this.#entries) {
      result.set(path, this.#toStatus(entry));
    }
    return result;
  }

  /** 移除不再属于当前来源列表的旧 socket 会话。 */
  prune(activePaths: readonly string[]): void {
    const keep = new Set(activePaths);
    for (const [path, entry] of this.#entries) {
      if (keep.has(path)) continue;
      this.#clearReconnectTimer(entry);
      const session = entry.session;
      entry.session = undefined;
      this.#entries.delete(path);
      session?.close("Core socket removed from active sources.");
    }
  }

  /**
   * 接收桌面主进程上报的系统睡眠/唤醒事件：
   * - `suspend`：暂停所有心跳与退避计时器，不计入连续失败。
   * - `resume`：清除睡眠退避惩罚，立即主动复核全部受管本机 core 会话。
   */
  async notifyPower(
    event: CorePowerEventKind,
    _at: number = this.#now(),
  ): Promise<"suspended" | "probing" | "idle"> {
    if (this.#closed) return "idle";
    const activeSockets = [...this.#entries.keys()];
    if (event === "suspend") {
      this.#suspended = true;
      for (const entry of this.#entries.values()) {
        this.#clearReconnectTimer(entry);
        entry.nextRetryAt = null;
        entry.session?.pauseHeartbeat();
      }
      if (activeSockets.length > 0) {
        this.#emitDiagnostic({
          kind: "degraded",
          scope: "local_core",
          stage: "heartbeat",
          code: "power_suspend",
          outcome: "suspended",
          sockets: activeSockets,
        });
      }
      return "suspended";
    }

    this.#suspended = false;
    if (activeSockets.length === 0) return "idle";

    this.#emitDiagnostic({
      kind: "degraded",
      scope: "local_core",
      stage: "heartbeat",
      code: "power_resume",
      outcome: "probing",
      sockets: activeSockets,
    });

    await Promise.allSettled(
      [...this.#entries.values()].map(async (entry) => {
        if (entry.identityLocked) return;
        const session = entry.session;
        if (session && session.state === "open") {
          const alive = await session.resumeHeartbeat({ probe: true });
          if (alive || entry.identityLocked || this.#suspended || this.#closed) return;
        }
        // 唤醒时会话已断或探测失败：清零睡眠前的失败惩罚并立即复核重连。
        this.#clearReconnectTimer(entry);
        entry.attempt = 0;
        entry.nextRetryAt = null;
        await this.#attemptReconnect(entry, false);
      }),
    );

    return "probing";
  }

  /** 获取某个 socket 上已建立且仍存活的长期会话与最新缓存快照（不额外发起 `terminal.list`）。 */
  getOpenByCoreId(
    activePaths: readonly string[],
    coreId: string,
  ): ManagedDirectorySnapshot | undefined {
    const allowed = new Set(activePaths);
    for (const [path, entry] of this.#entries) {
      if (!allowed.has(path)) continue;
      const session = entry.session;
      if (!session || session.state !== "open" || session.coreId !== coreId) continue;
      const cached = this.#cachedFor(entry, session.coreId, true);
      if (!cached) continue;
      return {
        path,
        session,
        coreId: session.coreId,
        coreName: session.coreName,
        directory: cached.directory,
        status: this.#toStatus(entry),
      };
    }
    return undefined;
  }

  /** 按当前活跃 socket 列出已打开且有缓存的本地会话（用于查找远端机器目标而不阻塞在慢目录上）。 */
  listOpenSnapshots(activePaths: readonly string[]): ManagedDirectorySnapshot[] {
    const allowed = new Set(activePaths);
    const snapshots: ManagedDirectorySnapshot[] = [];
    for (const [path, entry] of this.#entries) {
      if (!allowed.has(path)) continue;
      const session = entry.session;
      if (!session || session.state !== "open") continue;
      const cached = this.#cachedFor(entry, session.coreId, true);
      if (!cached) continue;
      snapshots.push({
        path,
        session,
        coreId: session.coreId,
        coreName: session.coreName,
        directory: cached.directory,
        status: this.#toStatus(entry),
      });
    }
    return snapshots;
  }

  /**
   * 经长期会话读取单个本机 core 的目录。
   * 单次 `terminal.list` 超时/业务暂败但核心经统一心跳/主动探测确认仍活时，返回缓存快照与 `freshness: "stale"`。
   */
  async readDirectory(
    path: string,
    options: { signal?: AbortSignal; finished?: boolean } = {},
  ): Promise<ManagedDirectorySnapshot> {
    const entry = this.#ensureEntry(path);
    const session = await this.#ensureSession(entry, options.signal);
    const sessionGeneration = session.generation;
    const callStartedAt = this.#now();
    const finished = options.finished ?? false;
    try {
      const directory = await readSessionDirectory(session, {
        finished,
        timeoutMs: this.#directoryTimeoutMs,
        ...(options.signal && { signal: options.signal }),
      });
      // 拒绝旧代次回复：若调用期间会话已被新代次替换，不得覆盖新状态。
      if (entry.session !== session || entry.generation !== sessionGeneration) {
        throw new CoreSessionError("stream", "closed", {
          method: "terminal.list",
          message: "Stale directory reply from superseded core session generation.",
        });
      }
      const syncedAt = this.#now();
      const snapshot: CachedDirectory = {
        coreId: session.coreId,
        coreName: session.coreName,
        directory,
        syncedAt,
      };
      if (finished) entry.lastDirectoryAll = snapshot;
      else entry.lastDirectoryLive = snapshot;
      entry.state = "connected";
      entry.freshness = "fresh";
      entry.lastErrorStage = null;
      entry.lastErrorCode = null;
      const status = this.#toStatus(entry);
      this.#emitStatusChanged(entry, status);
      return {
        path,
        session,
        coreId: session.coreId,
        coreName: session.coreName,
        directory,
        status,
      };
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (entry.session !== session && entry.generation !== sessionGeneration) {
        throw error;
      }

      const cached = this.#cachedFor(entry, session.coreId, finished);
      const transientRpcFailure = isCoreRpcTimeout(error) || error instanceof CoreRpcError;

      if (transientRpcFailure && session.state === "open" && cached) {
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
          sockets: [path],
          durationMs,
          generation: sessionGeneration,
        });

        const alive = await this.#verifySessionAlive(session, callStartedAt, options.signal);
        if (alive && entry.session === session && session.state === "open") {
          entry.state = "connected";
          entry.freshness = "stale";
          entry.lastErrorStage = error instanceof CoreSessionError ? error.stage : "rpc";
          entry.lastErrorCode = code;
          const status = this.#toStatus(entry);
          this.#emitStatusChanged(entry, status);
          return {
            path,
            session,
            coreId: session.coreId,
            coreName: session.coreName,
            directory: cached.directory,
            status,
          };
        }
      }

      // 非单次 RPC 暂败或统一主动探测已确认失联：回收坏会话并按状态机进入重连。
      if (session.state === "open" && !transientRpcFailure) {
        session.close("Directory read failed on core session.");
      }
      if (entry.session === session && session.state === "closed") {
        entry.session = undefined;
      }
      if (session.state === "closed" && !entry.identityLocked) {
        if (error instanceof CoreSessionError) {
          entry.lastErrorStage = error.stage;
          entry.lastErrorCode = error.code;
        }
        if (entry.hadConnected && !this.#closed) {
          this.#scheduleReconnect(entry);
        } else {
          entry.state = "unreachable";
          this.#emitStatusChanged(entry);
        }
      }
      throw error;
    }
  }

  /** 主动关闭所有受管会话（Companion 停止时调用）。 */
  close(): void {
    this.#closed = true;
    this.reset();
  }

  /** 清空现有会话与身份锁定，允许后续按新来源重新建连（切换 core 选择时调用）。 */
  reset(): void {
    const closing: CoreRpcSession[] = [];
    for (const entry of this.#entries.values()) {
      this.#clearReconnectTimer(entry);
      if (entry.session) closing.push(entry.session);
      entry.session = undefined;
      entry.connecting = undefined;
    }
    this.#entries.clear();
    for (const session of closing) {
      session.close("Core sessions reset.");
    }
  }

  #ensureEntry(path: string): ManagedCoreEntry {
    let entry = this.#entries.get(path);
    if (!entry) {
      entry = {
        path,
        session: undefined,
        connecting: undefined,
        reconnectTimer: undefined,
        generation: 0,
        expectedCoreId: undefined,
        identityLocked: false,
        hadConnected: false,
        state: "connecting",
        freshness: "syncing",
        attempt: 0,
        nextRetryAt: null,
        lastRecoveredAt: null,
        lastDirectoryAll: undefined,
        lastDirectoryLive: undefined,
        lastProjectedAt: null,
        lastErrorStage: null,
        lastErrorCode: null,
      };
      this.#entries.set(path, entry);
    }
    return entry;
  }

  async #ensureSession(entry: ManagedCoreEntry, signal?: AbortSignal): Promise<CoreRpcSession> {
    if (this.#closed) {
      throw new CoreSessionError("stream", "closed", {
        message: "Local core session manager is closed.",
      });
    }
    if (entry.identityLocked) {
      throw new CoreIdentityChangedError({
        ...(entry.expectedCoreId && { expectedCoreId: entry.expectedCoreId }),
      });
    }
    if (entry.session && entry.session.state === "open") {
      return entry.session;
    }
    if (!entry.connecting) {
      this.#clearReconnectTimer(entry);
      entry.nextRetryAt = null;
      const wasLost = entry.hadConnected;
      const attempt = entry.attempt;
      const nextGeneration = entry.generation + 1;
      const startedAt = this.#now();
      entry.state = wasLost ? "reconnecting" : "connecting";

      const connecting = CoreRpcSession.connect(entry.path, {
        ...(signal && { signal }),
        ...(entry.expectedCoreId && { expectedCoreId: entry.expectedCoreId }),
        generation: nextGeneration,
        idleHeartbeatMs: this.#idleHeartbeatMs,
        probeTimeoutMs: this.#probeTimeoutMs,
        onHeartbeat: (event) => this.#handleHeartbeat(entry, event),
      })
        .then((session) => {
          if (entry.connecting === connecting) entry.connecting = undefined;
          if (this.#closed || this.#entries.get(entry.path) !== entry) {
            session.close("Manager closed or replaced during connect.");
            throw new CoreSessionError("stream", "closed");
          }
          const durationMs = this.#now() - startedAt;
          entry.expectedCoreId = session.coreId;
          entry.identityLocked = false;
          entry.session = session;
          entry.generation = nextGeneration;
          entry.hadConnected = true;
          entry.state = "connected";
          entry.attempt = 0;
          entry.nextRetryAt = null;
          entry.lastErrorStage = null;
          entry.lastErrorCode = null;
          if (wasLost) {
            entry.lastRecoveredAt = this.#now();
          }
          if (this.#suspended) {
            session.pauseHeartbeat();
          }
          this.#emitDiagnostic({
            kind: "connected",
            scope: "local_core",
            stage: wasLost ? "connect" : "handshake",
            code: "ok",
            outcome: wasLost ? "recovered" : "ok",
            sockets: [entry.path],
            durationMs,
            ...(wasLost && attempt > 0 && { attempt }),
            generation: nextGeneration,
          });
          session.addCloseListener((closeError) => {
            this.#handleSessionClose(entry, session, closeError);
          });
          const status = this.#toStatus(entry);
          this.#emitStatusChanged(entry, status);
          for (const listener of this.#sessionOpenedListeners) {
            listener({
              path: entry.path,
              session,
              generation: nextGeneration,
              recovered: wasLost,
              status,
            });
          }
          return session;
        })
        .catch((error: unknown) => {
          if (entry.connecting === connecting) entry.connecting = undefined;
          const durationMs = this.#now() - startedAt;
          if (this.#closed || this.#entries.get(entry.path) !== entry) {
            throw error;
          }
          if (error instanceof CoreIdentityChangedError) {
            this.#handleIdentityChanged(entry, error);
            throw error;
          }
          if (entry.session === undefined) {
            const stage = error instanceof CoreSessionError ? error.stage : ("connect" as const);
            const code = error instanceof CoreSessionError ? error.code : "connect_failed";
            entry.lastErrorStage = stage;
            entry.lastErrorCode = code;
            if (!this.#suspended) {
              this.#emitDiagnostic({
                kind: "unreachable",
                scope: "local_core",
                stage: stage === "stream" ? "close" : stage,
                code,
                outcome: "failed",
                sockets: [entry.path],
                durationMs:
                  error instanceof CoreSessionError && error.durationMs !== undefined
                    ? error.durationMs
                    : durationMs,
                ...(attempt > 0 && { attempt }),
                generation: entry.generation,
              });
              if (entry.hadConnected) {
                this.#scheduleReconnect(entry);
              } else {
                entry.state = "unreachable";
                this.#emitStatusChanged(entry);
              }
            }
          }
          throw error;
        })
        .finally(() => {
          if (entry.connecting === connecting) entry.connecting = undefined;
        });
      entry.connecting = connecting;
    }
    return entry.connecting;
  }

  async #verifySessionAlive(
    session: CoreRpcSession,
    sinceAt: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    // 慢 RPC 期间同一会话已有其他回复或通知，证明 core 进程仍存活。
    if (session.lastActivityAt > sinceAt && session.state === "open") {
      return true;
    }
    try {
      await session.probeNow("manual", signal);
      return session.state === "open";
    } catch (error) {
      if (signal?.aborted) throw error;
      return false;
    }
  }

  #handleHeartbeat(entry: ManagedCoreEntry, event: CoreHeartbeatEvent): void {
    if (this.#closed || this.#entries.get(entry.path) !== entry) return;
    // 拒绝旧代次心跳事件。
    if (event.generation !== entry.generation) return;

    if (event.outcome === "ok") {
      if (event.trigger === "wake") {
        this.#emitDiagnostic({
          kind: "connected",
          scope: "local_core",
          stage: "heartbeat",
          code: "ok",
          outcome: "ok",
          sockets: [entry.path],
          durationMs: event.durationMs,
          generation: event.generation,
        });
      }
      return;
    }

    if (event.outcome === "identity_changed") {
      this.#handleIdentityChanged(
        entry,
        new CoreIdentityChangedError({
          ...(entry.expectedCoreId && { expectedCoreId: entry.expectedCoreId }),
        }),
      );
      return;
    }

    if (!this.#suspended) {
      this.#emitDiagnostic({
        kind: "unreachable",
        scope: "local_core",
        stage: "heartbeat",
        code: event.code ?? "timeout",
        outcome: "failed",
        sockets: [entry.path],
        durationMs: event.durationMs,
        generation: event.generation,
      });
    }
  }

  #handleSessionClose(
    entry: ManagedCoreEntry,
    session: CoreRpcSession,
    closeError: CoreSessionError,
  ): void {
    // 拒绝旧代次会话的关闭回调。
    if (entry.session !== session) return;
    entry.session = undefined;
    if (this.#closed || this.#entries.get(entry.path) !== entry) return;

    if (closeError.stage === "identity" && closeError.code === "identity_changed") {
      const cause = closeError.cause;
      this.#handleIdentityChanged(
        entry,
        cause instanceof CoreIdentityChangedError
          ? cause
          : new CoreIdentityChangedError({
              ...(entry.expectedCoreId && { expectedCoreId: entry.expectedCoreId }),
            }),
      );
      return;
    }

    entry.lastErrorStage = closeError.stage;
    entry.lastErrorCode = closeError.code;

    if (closeError.stage === "stream") {
      this.#emitDiagnostic({
        kind: "unreachable",
        scope: "local_core",
        stage: "close",
        code: closeError.code,
        outcome: this.#suspended ? "suspended" : "reconnecting",
        sockets: [entry.path],
        generation: session.generation,
      });
    }

    if (this.#suspended) {
      // 睡眠期间连接断开不计入连续失败、不排退避，等系统唤醒时立即复核。
      entry.state = "reconnecting";
      entry.nextRetryAt = null;
      this.#emitStatusChanged(entry);
      return;
    }

    this.#scheduleReconnect(entry);
  }

  #handleIdentityChanged(entry: ManagedCoreEntry, error: CoreIdentityChangedError): void {
    const alreadyLocked = entry.identityLocked;
    this.#clearReconnectTimer(entry);
    entry.identityLocked = true;
    entry.session = undefined;
    entry.state = "unreachable";
    entry.nextRetryAt = null;
    entry.lastErrorStage = "identity";
    entry.lastErrorCode = "identity_changed";
    entry.lastDirectoryAll = undefined;
    entry.lastDirectoryLive = undefined;
    entry.lastProjectedAt = null;
    this.#emitStatusChanged(entry);
    if (alreadyLocked) return;

    this.#emitDiagnostic({
      kind: "unreachable",
      scope: "local_core",
      stage: "identity",
      code: "identity_changed",
      outcome: "identity_changed",
      sockets: [entry.path],
      generation: entry.generation,
    });
    if (entry.expectedCoreId) {
      this.#onIdentityChanged?.({
        path: entry.path,
        expectedCoreId: error.expectedCoreId ?? entry.expectedCoreId,
        actualCoreId: error.actualCoreId,
        generation: entry.generation,
      });
    }
  }

  #scheduleReconnect(entry: ManagedCoreEntry): void {
    if (this.#closed || this.#suspended || entry.identityLocked || entry.session) return;
    entry.state = "reconnecting";
    if (entry.reconnectTimer || entry.connecting) return;

    const delay = computeReconnectDelay(entry.attempt, {
      baseDelayMs: this.#reconnectBaseDelayMs,
      maxDelayMs: this.#reconnectMaxDelayMs,
      jitterRatio: this.#reconnectJitterRatio,
      ...(this.#random && { random: this.#random }),
    });
    entry.nextRetryAt = this.#now() + delay;
    this.#emitStatusChanged(entry);
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = undefined;
      if (this.#closed || this.#suspended || entry.identityLocked || entry.session) return;
      void this.#attemptReconnect(entry, true);
    }, delay);
  }

  async #attemptReconnect(entry: ManagedCoreEntry, countAttempt: boolean): Promise<void> {
    if (this.#closed || this.#suspended || entry.identityLocked || entry.session) return;
    if (countAttempt) {
      entry.attempt += 1;
      entry.nextRetryAt = null;
      this.#emitStatusChanged(entry);
    }
    try {
      await this.#ensureSession(entry);
    } catch {
      // 失败状态、诊断日志与下一次退避已在 #ensureSession 中统一处理。
    }
  }

  #clearReconnectTimer(entry: ManagedCoreEntry): void {
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = undefined;
    }
  }

  #toStatus(entry: ManagedCoreEntry): LocalCoreStatus {
    const latestSyncedAt = Math.max(
      entry.lastDirectoryAll?.syncedAt ?? -1,
      entry.lastDirectoryLive?.syncedAt ?? -1,
      entry.lastProjectedAt ?? -1,
    );
    return {
      state: entry.state,
      generation: entry.generation,
      freshness: entry.freshness,
      lastSyncedAt: latestSyncedAt >= 0 ? latestSyncedAt : null,
      lastErrorStage: entry.lastErrorStage,
      lastErrorCode: entry.lastErrorCode,
      attempt: entry.attempt,
      nextRetryAt: entry.nextRetryAt,
      suspended: this.#suspended,
      lastRecoveredAt: entry.lastRecoveredAt,
    };
  }

  #emitStatusChanged(entry: ManagedCoreEntry, precomputed?: LocalCoreStatus): void {
    if (this.#statusChangedListeners.size === 0) return;
    const status = precomputed ?? this.#toStatus(entry);
    const event: LocalCoreStatusChangedEvent = {
      path: entry.path,
      coreId: entry.session?.coreId ?? entry.expectedCoreId,
      status,
    };
    for (const listener of this.#statusChangedListeners) {
      listener(event);
    }
  }

  #emitDiagnostic(event: CoreLogRecordInput): void {
    this.#onDiagnostic?.(event);
  }

  #cachedFor(
    entry: ManagedCoreEntry,
    coreId: string,
    finished: boolean,
  ): CachedDirectory | undefined {
    const primary = finished ? entry.lastDirectoryAll : entry.lastDirectoryLive;
    if (primary && primary.coreId === coreId) return primary;
    const fallback = finished ? entry.lastDirectoryLive : entry.lastDirectoryAll;
    if (fallback && fallback.coreId === coreId) return fallback;
    return undefined;
  }
}
