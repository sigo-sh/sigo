import {
  CoreIdentityChangedError,
  CoreRpcError,
  CoreRpcSession,
  CoreSessionError,
  DEFAULT_RPC_TIMEOUT_MS,
  isCoreRpcTimeout,
  probeCoreAlive,
  readSessionDirectory,
  type CoreSessionErrorStage,
} from "@sigo/hc-rpc";

import type { DirectoryFreshness, LocalCoreConnectionState, LocalCoreStatus } from "../contract.ts";

/** 单次目录 RPC 超时后，用于确认 core 进程未挂死的独立主动探测时限。 */
const DEFAULT_LIVENESS_PROBE_TIMEOUT_MS = 2_000;

export interface LocalCoreManagerOptions {
  /** 目录读取（`terminal.list`）的单次 RPC 超时，默认沿用 3000ms。 */
  directoryTimeoutMs?: number;
  /** 单次目录超时后的独立探活时限，默认 2000ms。 */
  probeTimeoutMs?: number;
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
  generation: number;
  state: LocalCoreConnectionState;
  freshness: DirectoryFreshness;
  lastDirectoryAll: CachedDirectory | undefined;
  lastDirectoryLive: CachedDirectory | undefined;
  lastErrorStage: CoreSessionErrorStage | null;
  lastErrorCode: string | null;
}

function toStatus(entry: ManagedCoreEntry): LocalCoreStatus {
  const latestSyncedAt = Math.max(
    entry.lastDirectoryAll?.syncedAt ?? -1,
    entry.lastDirectoryLive?.syncedAt ?? -1,
  );
  return {
    state: entry.state,
    generation: entry.generation,
    freshness: entry.freshness,
    lastSyncedAt: latestSyncedAt >= 0 ? latestSyncedAt : null,
    lastErrorStage: entry.lastErrorStage,
    lastErrorCode: entry.lastErrorCode,
  };
}

/**
 * 本机 core 的长期控制会话管理器（SIGO-256 骨架，供 Stage 2~6 扩展）。
 * 每个本机 core socket 维持一条长期 framed `CoreRpcSession`：
 * - 单次 `terminal.list` 超时或暂时失败时，只要共享会话仍存活且核心经活动/主动探活确认未挂死，
 *   就保留上次目录快照并将目录新鲜度标为 `stale`，不把整台本机 core 判成失联。
 * - socket 关闭或主动探活也失败时，才结束会话并标记 `unreachable`。
 */
export class LocalCoreSessionManager {
  readonly #entries = new Map<string, ManagedCoreEntry>();
  readonly #directoryTimeoutMs: number;
  readonly #probeTimeoutMs: number;
  #closed = false;

  constructor(options: LocalCoreManagerOptions = {}) {
    this.#directoryTimeoutMs = options.directoryTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.#probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_LIVENESS_PROBE_TIMEOUT_MS;
  }

  /** 移除不再属于当前来源列表的旧 socket 会话。 */
  prune(activePaths: readonly string[]): void {
    const keep = new Set(activePaths);
    for (const [path, entry] of this.#entries) {
      if (keep.has(path)) continue;
      entry.session?.close("Core socket removed from active sources.");
      this.#entries.delete(path);
    }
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
        status: toStatus(entry),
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
        status: toStatus(entry),
      });
    }
    return snapshots;
  }

  /**
   * 经长期会话读取单个本机 core 的目录。
   * 单次 `terminal.list` 超时/业务暂败但核心仍活时，返回缓存快照与 `freshness: "stale"`。
   */
  async readDirectory(
    path: string,
    options: { signal?: AbortSignal; finished?: boolean } = {},
  ): Promise<ManagedDirectorySnapshot> {
    const entry = this.#ensureEntry(path);
    const session = await this.#ensureSession(entry, options.signal);
    const callStartedAt = Date.now();
    const finished = options.finished ?? false;
    try {
      const directory = await readSessionDirectory(session, {
        finished,
        timeoutMs: this.#directoryTimeoutMs,
        ...(options.signal && { signal: options.signal }),
      });
      const syncedAt = Date.now();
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
      return {
        path,
        session,
        coreId: session.coreId,
        coreName: session.coreName,
        directory,
        status: toStatus(entry),
      };
    } catch (error) {
      // 调用方主动取消（如 HTTP 断开或 Companion 停止）直接抛出，不影响会话状态。
      if (options.signal?.aborted) throw error;

      const cached = this.#cachedFor(entry, session.coreId, finished);
      const transientRpcFailure = isCoreRpcTimeout(error) || error instanceof CoreRpcError;

      if (transientRpcFailure && session.state === "open" && cached) {
        const alive = await this.#confirmCoreAlive(entry, session, callStartedAt, options.signal);
        if (alive && session.state === "open") {
          entry.state = "connected";
          entry.freshness = "stale";
          entry.lastErrorStage = error instanceof CoreSessionError ? error.stage : "rpc";
          entry.lastErrorCode =
            error instanceof CoreSessionError
              ? error.code
              : typeof error.kind === "string"
                ? error.kind
                : "rpc_error";
          return {
            path,
            session,
            coreId: session.coreId,
            coreName: session.coreName,
            directory: cached.directory,
            status: toStatus(entry),
          };
        }
      }

      // 连接已断或主动探活失败：标记为失联并回收坏会话。
      if (session.state === "open" && !transientRpcFailure) {
        session.close("Directory read failed on core session.");
      }
      if (entry.session === session && session.state === "closed") {
        entry.session = undefined;
      }
      if (session.state === "closed") {
        entry.state = "unreachable";
        if (error instanceof CoreSessionError) {
          entry.lastErrorStage = error.stage;
          entry.lastErrorCode = error.code;
        }
      }
      throw error;
    }
  }

  /** 主动关闭所有受管会话（Companion 停止或用户切换 core 时调用）。 */
  close(): void {
    this.#closed = true;
    this.reset();
  }

  /** 清空现有会话并允许后续按新来源重新建连（切换 core 选择时调用）。 */
  reset(): void {
    for (const entry of this.#entries.values()) {
      entry.session?.close("Core sessions reset.");
      entry.session = undefined;
      entry.connecting = undefined;
    }
    this.#entries.clear();
  }

  #ensureEntry(path: string): ManagedCoreEntry {
    let entry = this.#entries.get(path);
    if (!entry) {
      entry = {
        path,
        session: undefined,
        connecting: undefined,
        generation: 0,
        state: "connecting",
        freshness: "syncing",
        lastDirectoryAll: undefined,
        lastDirectoryLive: undefined,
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
    if (entry.session && entry.session.state === "open") {
      return entry.session;
    }
    if (!entry.connecting) {
      entry.state = entry.generation > 0 ? "reconnecting" : "connecting";
      const connecting = CoreRpcSession.connect(entry.path, {
        ...(signal && { signal }),
      })
        .then((session) => {
          if (this.#closed || this.#entries.get(entry.path) !== entry) {
            session.close("Manager closed or replaced during connect.");
            throw new CoreSessionError("stream", "closed");
          }
          // core 重启更换身份时丢弃旧核心的缓存目录，避免新旧核心混用。
          if (entry.lastDirectoryAll && entry.lastDirectoryAll.coreId !== session.coreId) {
            entry.lastDirectoryAll = undefined;
          }
          if (entry.lastDirectoryLive && entry.lastDirectoryLive.coreId !== session.coreId) {
            entry.lastDirectoryLive = undefined;
          }
          entry.session = session;
          entry.generation += 1;
          entry.state = "connected";
          entry.lastErrorStage = null;
          entry.lastErrorCode = null;
          session.addCloseListener((closeError) => {
            if (entry.session !== session) return;
            entry.session = undefined;
            entry.state = "unreachable";
            entry.lastErrorStage = closeError.stage;
            entry.lastErrorCode = closeError.code;
          });
          return session;
        })
        .catch((error: unknown) => {
          if (entry.session === undefined) {
            entry.state = "unreachable";
            if (error instanceof CoreSessionError) {
              entry.lastErrorStage = error.stage;
              entry.lastErrorCode = error.code;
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

  async #confirmCoreAlive(
    entry: ManagedCoreEntry,
    session: CoreRpcSession,
    sinceAt: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    // 若在本次慢请求期间，同一长期会话上已有其他回复或事件到达，已足以证明 core 进程存活。
    if (session.lastActivityAt > sinceAt && session.state === "open") {
      return true;
    }
    try {
      await probeCoreAlive(entry.path, {
        expectedCoreId: session.coreId,
        timeoutMs: this.#probeTimeoutMs,
        ...(signal && { signal }),
      });
      return session.state === "open";
    } catch (probeError) {
      if (signal?.aborted) throw probeError;
      // 独立探活失败（核心冻住/重启换身份/退出）：销毁失活会话，让上层按失联处理。
      session.close("Core failed active liveness probe after RPC timeout.");
      if (entry.session === session) entry.session = undefined;
      entry.state = "unreachable";
      if (probeError instanceof CoreIdentityChangedError) {
        entry.lastErrorStage = "identity";
        entry.lastErrorCode = "identity_changed";
        entry.lastDirectoryAll = undefined;
        entry.lastDirectoryLive = undefined;
      } else if (probeError instanceof CoreSessionError) {
        entry.lastErrorStage = probeError.stage;
        entry.lastErrorCode = probeError.code;
      } else {
        entry.lastErrorStage = "heartbeat";
        entry.lastErrorCode = "timeout";
      }
      return false;
    }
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
