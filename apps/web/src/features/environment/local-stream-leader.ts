import {
  clientTransportScopeSchema,
  environmentDirectorySchema,
  localCoreStatusSchema,
  machineTargetStatusSchema,
  type ClientTransportScope,
  type EnvironmentProjectionState,
} from "@sigo/environment/contract";
import { z } from "zod";

// 本机浏览器多标签页共享同一条 `/api/environment/stream`（SIGO-262）：
// 同源下经 `navigator.locks` 选出唯一 Leader 保持 1 条流连接，保护 HTTP/1.1 6 连接池，
// 并经 `BroadcastChannel` 实时同步状态给所有 Follower，彻底消除 `/api/terminals` 周期轮询。

const sharedProjectionSchema = z.object({
  revision: z.number().int().positive(),
  generation: z.number().int().nonnegative(),
  directory: environmentDirectorySchema,
  localCore: localCoreStatusSchema,
  machines: z.array(machineTargetStatusSchema),
});

const sharedStateSchema = z.object({
  kind: z.literal("state"),
  status: z.enum(["connecting", "ready", "error", "local_unauthorized"]),
  transportScope: clientTransportScopeSchema,
  coreUnavailable: z.boolean(),
  projection: sharedProjectionSchema.optional(),
  updatedAt: z.number().int().nonnegative(),
  errorUpdatedAt: z.number().int().nonnegative(),
  disconnectedAt: z.number().int().nonnegative(),
  errorMessage: z.string().nullable(),
  streamDisconnected: z.boolean(),
  retryAttempt: z.number().int().nonnegative(),
  nextRetryAt: z.number().int().nonnegative().nullable(),
  recoveries: z.number().int().nonnegative(),
});

const coordinatorMessageSchema = z.discriminatedUnion("kind", [
  sharedStateSchema,
  z.object({ kind: z.literal("sync") }),
  z.object({ kind: z.literal("reconnect") }),
]);

export interface SharedLocalProjectionState {
  readonly status: "connecting" | "ready" | "error" | "local_unauthorized";
  readonly transportScope: ClientTransportScope;
  readonly coreUnavailable: boolean;
  readonly projection: EnvironmentProjectionState | undefined;
  readonly updatedAt: number;
  readonly errorUpdatedAt: number;
  readonly disconnectedAt: number;
  readonly errorMessage: string | null;
  readonly streamDisconnected: boolean;
  readonly retryAttempt: number;
  readonly nextRetryAt: number | null;
  readonly recoveries: number;
}

export interface LocalStreamCoordinator {
  broadcast(state: SharedLocalProjectionState): void;
  requestReconnect(): void;
  dispose(): void;
}

export interface LocalStreamCoordinatorCallbacks {
  onBecomeLeader(signal: AbortSignal): void;
  onRemoteState(state: SharedLocalProjectionState): void;
  onReconnectRequest(): void;
  getCurrentState(): SharedLocalProjectionState | undefined;
}

/** 当前浏览器环境是否支持同源多标签选主共享流。 */
export function supportsLocalStreamCoordinator(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.locks) &&
    typeof BroadcastChannel !== "undefined"
  );
}

function postChannel(channel: BroadcastChannel, payload: unknown): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel 只在同源内广播，只接收一个参数。
  channel.postMessage(payload);
}

/**
 * 为本机浏览器的某个 `environmentId` 启动同源单主共享协调：
 * - 取得独占锁的标签页作为 Leader 跑唯一一条 `/api/environment/stream` 并广播状态；
 * - 其余标签页作为 Follower 仅通过 `BroadcastChannel` 接收实时状态，不占用 HTTP/1.1 连接；
 * - Leader 关闭或进入 bfcache（`pagehide`）时立即释放锁，由下一个标签页无感接任。
 */
export function startLocalStreamCoordinator(
  environmentId: string,
  callbacks: LocalStreamCoordinatorCallbacks,
): LocalStreamCoordinator {
  const channel = new BroadcastChannel(`sigo:env-stream:${environmentId}`);
  const lockName = `sigo:env-stream-leader:${environmentId}`;
  let disposed = false;
  let leader = false;
  let leadership: AbortController | undefined;
  let acquireAbort: AbortController | undefined;

  function releaseLeadership(): void {
    leader = false;
    leadership?.abort();
    leadership = undefined;
    acquireAbort?.abort();
    acquireAbort = undefined;
  }

  function requestLeadership(): void {
    if (disposed || acquireAbort) return;
    const attempt = new AbortController();
    acquireAbort = attempt;
    void navigator.locks
      .request(lockName, { mode: "exclusive", signal: attempt.signal }, async () => {
        if (disposed || attempt.signal.aborted) return;
        const owned = new AbortController();
        leadership = owned;
        leader = true;
        callbacks.onBecomeLeader(owned.signal);
        await new Promise<void>((resolve) => {
          owned.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      })
      .catch(() => {
        // 主动取消锁竞争（卸载或 pagehide）时忽略 AbortError。
      });
  }

  function onMessage(event: MessageEvent): void {
    const parsed = coordinatorMessageSchema.safeParse(event.data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.kind === "sync") {
      if (!leader) return;
      const current = callbacks.getCurrentState();
      if (current) postChannel(channel, { kind: "state", ...current });
      return;
    }
    if (message.kind === "reconnect") {
      if (leader) callbacks.onReconnectRequest();
      return;
    }
    if (!leader) {
      callbacks.onRemoteState({
        status: message.status,
        transportScope: message.transportScope,
        coreUnavailable: message.coreUnavailable,
        projection: message.projection,
        updatedAt: message.updatedAt,
        errorUpdatedAt: message.errorUpdatedAt,
        disconnectedAt: message.disconnectedAt,
        errorMessage: message.errorMessage,
        streamDisconnected: message.streamDisconnected,
        retryAttempt: message.retryAttempt,
        nextRetryAt: message.nextRetryAt,
        recoveries: message.recoveries,
      });
    }
  }

  function onPageHide(): void {
    releaseLeadership();
  }

  function onPageShow(): void {
    if (!disposed) {
      requestLeadership();
      postChannel(channel, { kind: "sync" });
    }
  }

  channel.addEventListener("message", onMessage);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);

  requestLeadership();
  postChannel(channel, { kind: "sync" });

  return {
    broadcast(state) {
      if (!disposed && leader) {
        postChannel(channel, { kind: "state", ...state });
      }
    },
    requestReconnect() {
      if (disposed) return;
      if (leader) callbacks.onReconnectRequest();
      else postChannel(channel, { kind: "reconnect" });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      releaseLeadership();
      channel.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      channel.close();
    },
  };
}
