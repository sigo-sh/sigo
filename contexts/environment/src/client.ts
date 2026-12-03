import {
  applyEnvironmentStreamEvent,
  type EnvironmentProjectionState,
  type EnvironmentStreamEvent,
} from "./contract.ts";

// Web 与 Mobile 客户端共用的环境投影流辅助（React-free，仅使用跨运行时标准 API）：
// - 统一断链指数退避、可唤醒等待、本机 core 失联判定与事件流归约（含跳号重同步与恢复计数判定）。

/** 环境投影流断链后的默认最小退避（毫秒）。 */
export const DEFAULT_ENVIRONMENT_STREAM_RETRY_MIN_MS: number = 500;
/** 环境投影流断链后的默认最大退避（毫秒）。 */
export const DEFAULT_ENVIRONMENT_STREAM_RETRY_MAX_MS: number = 15_000;
/** 等待新设备批准时的默认轮询间隔（毫秒）。 */
export const DEFAULT_APPROVAL_POLL_MS: number = 2_000;

export interface EnvironmentStreamRetryOptions {
  readonly minMs?: number;
  readonly maxMs?: number;
}

/**
 * 计算客户端环境投影流下一次重连的退避时长（毫秒）。
 * `attempt` 从 0 开始：第 0 次为 `minMs`，随后翻倍并封顶到 `maxMs`。
 */
export function computeEnvironmentStreamRetryDelay(
  attempt: number,
  options: EnvironmentStreamRetryOptions = {},
): number {
  const minMs = Math.max(1, options.minMs ?? DEFAULT_ENVIRONMENT_STREAM_RETRY_MIN_MS);
  const maxMs = Math.max(minMs, options.maxMs ?? DEFAULT_ENVIRONMENT_STREAM_RETRY_MAX_MS);
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(minMs * 2 ** safeAttempt, maxMs);
}

/**
 * 可被外部中止或唤醒中断的等待：
 * - `signal` 中止（例如停止流/切后台）或 `wake` 中止（例如网络恢复/用户点按立即重连）时立即返回。
 */
export function pauseWithWake(ms: number, signal: AbortSignal, wake: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || wake.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      wake.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
    wake.addEventListener("abort", done, { once: true });
  });
}

/** 判断当前环境投影中的本机 core 是否处于失联/重连态。 */
export function isLocalCoreDisconnected(
  projection: EnvironmentProjectionState | undefined,
): boolean {
  const state = projection?.localCore.state;
  return state === "reconnecting" || state === "unreachable";
}

export interface EnvironmentStreamReductionOptions {
  /** 是否忽略旧状态以新快照强行重置（例如显式 retry 后）。 */
  readonly forceReset?: boolean;
  /** 本条事件到达前客户端是否曾处于传输断联或本机 core 失联态。 */
  readonly hadDisconnection?: boolean;
}

export type EnvironmentStreamReduction =
  | {
      readonly kind: "resync";
      readonly state: EnvironmentProjectionState | undefined;
    }
  | {
      readonly kind: "applied";
      readonly state: EnvironmentProjectionState;
      readonly localCoreDisconnected: boolean;
      /** 是否刚从传输中断或本机 core 失联恢复到可用态（供各端统一递增 `recoveries`）。 */
      readonly recovered: boolean;
    };

/**
 * 统一归约一条 `/api/environment/stream` 帧事件：
 * - 处理跳号触发重同步（`resync`）；
 * - 计算最新投影、本机 core 失联态以及是否完成一轮从断联到恢复的跃迁。
 */
export function reduceEnvironmentStreamEvent(
  current: EnvironmentProjectionState | undefined,
  event: EnvironmentStreamEvent,
  options: EnvironmentStreamReductionOptions = {},
): EnvironmentStreamReduction {
  const base = options.forceReset ? undefined : current;
  const applied = applyEnvironmentStreamEvent(base, event);
  if (applied.resyncRequired || !applied.state) {
    return { kind: "resync", state: applied.state };
  }
  const localCoreDisconnected = isLocalCoreDisconnected(applied.state);
  const wasDisconnected = options.hadDisconnection === true || isLocalCoreDisconnected(current);
  const recovered = wasDisconnected && !localCoreDisconnected;
  return {
    kind: "applied",
    state: applied.state,
    localCoreDisconnected,
    recovered,
  };
}
