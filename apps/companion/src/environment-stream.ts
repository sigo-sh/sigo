import type { EnvironmentStreamEvent } from "@sigo/environment/contract";
import type {
  EnvironmentProjection,
  EnvironmentProjectionSnapshot,
} from "@sigo/environment/server";

import type { WorkbenchAccess, WorkbenchRequest } from "./workbench.ts";

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
} as const;

const encoder = new TextEncoder();

const DEFAULT_HIGH_WATER_BYTES = 16 * 1024;
const DEFAULT_MAX_PENDING_EVENTS = 32;
const DEFAULT_HEARTBEAT_MS = 15_000;
const SESSION_CHECK_MS = 1_000;

export interface EnvironmentStreamOptions {
  /** 流缓冲高水位字节数，默认 16 KiB。 */
  highWaterBytes?: number;
  /** 积压事件条数达到该上限时折叠为消费落后标记，恢复读取时补发新快照（默认 32）。 */
  maxPendingEvents?: number;
  /** 空闲心跳周期（毫秒），默认 15000。 */
  heartbeatMs?: number;
}

function reject(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function encodeEvent(event: EnvironmentStreamEvent): Uint8Array {
  return encoder.encode(JSON.stringify(event) + "\n");
}

function toSnapshotEvent(
  snapshot: EnvironmentProjectionSnapshot,
  reason: "initial" | "lagged",
): Extract<EnvironmentStreamEvent, { kind: "snapshot" }> {
  return {
    kind: "snapshot",
    revision: snapshot.revision,
    generation: snapshot.generation,
    reason,
    directory: snapshot.directory,
    localCore: snapshot.localCore,
    machines: [...snapshot.machines],
  };
}

/**
 * 统一环境投影流端点处理（`POST /api/environment/stream`，NDJSON）：
 * - 支持本机主人与受信设备（复用 Access `directory` 证明 + `watchAccessSession` 撤销立即断流）。
 * - 首帧下发带 `revision` / `generation` 的全量快照，随后按序下发 `delta` / `status` / `heartbeat`。
 * - 消费方读取落后时自动折叠中间增量，待其恢复读取后立即补发最新 `snapshot`（`reason: "lagged"`）收敛。
 */
export async function handleEnvironmentStream(
  request: WorkbenchRequest,
  projection: EnvironmentProjection | undefined,
  access: WorkbenchAccess,
  options: EnvironmentStreamOptions = {},
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  const authError = access.authorize("directory", body);
  if (authError) return reject(authError === "invalid_request" ? 400 : 403, authError);
  if (!projection) return reject(503, "core_unavailable");

  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  if (request.signal?.aborted) abort();
  else request.signal?.addEventListener("abort", abort, { once: true });
  const unwatch = access.watch(controller);

  let initial: EnvironmentProjectionSnapshot | undefined;
  try {
    initial = await projection.ensureReady(signal);
  } catch {
    // 若 core 曾连上但此刻正在自动重连，返回带 reconnecting 状态的快照让客户端即时展示并等待恢复；
    // 从未连上过或请求已被中止时返回 503 / 401。
    initial = projection.getSnapshot();
    if (!initial || signal.aborted || !access.active()) {
      unwatch();
      request.signal?.removeEventListener("abort", abort);
      if (!access.active()) return reject(401, "session_required");
      return reject(503, "core_unavailable");
    }
  }

  if (signal.aborted || !access.active()) {
    unwatch();
    request.signal?.removeEventListener("abort", abort);
    return reject(401, "session_required");
  }

  const highWaterBytes = options.highWaterBytes ?? DEFAULT_HIGH_WATER_BYTES;
  const maxPendingEvents = options.maxPendingEvents ?? DEFAULT_MAX_PENDING_EVENTS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  let open = true;
  let lastSentRevision = initial.revision;
  let lastSentGeneration = initial.generation;
  const pendingQueue: EnvironmentStreamEvent[] = [];
  let needsLagSnapshot = false;
  let unsubscribe: (() => void) | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let sessionTimer: ReturnType<typeof setInterval> | undefined;
  let pullHandler: (() => void) | undefined;

  function release() {
    unsubscribe?.();
    unsubscribe = undefined;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
    if (sessionTimer) {
      clearInterval(sessionTimer);
      sessionTimer = undefined;
    }
    unwatch();
    request.signal?.removeEventListener("abort", abort);
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      start(sink) {
        function finish() {
          if (!open) return;
          open = false;
          pendingQueue.length = 0;
          release();
          try {
            sink.close();
          } catch {
            // 流已关闭或取消时忽略。
          }
        }

        function writeNow(event: EnvironmentStreamEvent): void {
          if (!open || signal.aborted) return;
          sink.enqueue(encodeEvent(event));
          lastSentRevision = event.revision;
          lastSentGeneration = event.generation;
        }

        function flush(): void {
          if (!open || signal.aborted) return;
          if (!access.active()) {
            controller.abort();
            return;
          }
          if (needsLagSnapshot) {
            if ((sink.desiredSize ?? 0) <= 0) return;
            needsLagSnapshot = false;
            pendingQueue.length = 0;
            const latest = projection!.getSnapshot();
            if (
              latest &&
              (latest.generation > lastSentGeneration || latest.revision > lastSentRevision)
            ) {
              writeNow(toSnapshotEvent(latest, "lagged"));
            }
            return;
          }
          while (pendingQueue.length > 0 && (sink.desiredSize ?? 0) > 0) {
            const next = pendingQueue.shift();
            if (!next) break;
            if (
              next.generation < lastSentGeneration ||
              (next.generation === lastSentGeneration && next.revision <= lastSentRevision)
            ) {
              continue;
            }
            writeNow(next);
          }
        }

        // 首帧发送带版本的全量快照。
        writeNow(toSnapshotEvent(initial, "initial"));

        unsubscribe = projection.subscribeStream((event) => {
          if (!open || signal.aborted) return;
          if (!access.active()) {
            controller.abort();
            return;
          }
          if (
            event.generation < lastSentGeneration ||
            (event.generation === lastSentGeneration && event.revision <= lastSentRevision)
          ) {
            return;
          }

          // 若客户端消费畅通且之前没有落后积压，直接下发。
          if (!needsLagSnapshot && pendingQueue.length === 0 && (sink.desiredSize ?? 0) > 0) {
            writeNow(event);
            return;
          }

          // 消费方出现背压：若新事件本身已是 snapshot 则直接替换积压队列；否则累计到上限后折叠为滞后快照。
          if (event.kind === "snapshot") {
            needsLagSnapshot = false;
            pendingQueue.length = 0;
            pendingQueue.push(event);
            return;
          }
          if (needsLagSnapshot) return;
          if (pendingQueue.length >= maxPendingEvents) {
            needsLagSnapshot = true;
            pendingQueue.length = 0;
            return;
          }
          pendingQueue.push(event);
        });

        if (heartbeatMs > 0) {
          heartbeatTimer = setInterval(() => {
            if (!open || signal.aborted) return;
            if (!access.active()) {
              controller.abort();
              return;
            }
            if (!needsLagSnapshot && pendingQueue.length === 0 && (sink.desiredSize ?? 0) > 0) {
              sink.enqueue(
                encodeEvent({
                  kind: "heartbeat",
                  revision: lastSentRevision,
                  generation: lastSentGeneration,
                  at: Date.now(),
                }),
              );
            }
          }, heartbeatMs);
        }

        sessionTimer = setInterval(() => {
          if (!access.active()) controller.abort();
        }, SESSION_CHECK_MS);

        if (signal.aborted) finish();
        else signal.addEventListener("abort", finish, { once: true });

        // 保存 flush 给 pull 回调调用。
        pullHandler = () => flush();
      },
      pull() {
        pullHandler?.();
      },
      cancel() {
        if (!open) return;
        open = false;
        pendingQueue.length = 0;
        release();
        controller.abort();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: highWaterBytes }),
  );

  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}
