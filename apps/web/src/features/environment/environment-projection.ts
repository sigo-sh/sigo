import {
  applyEnvironmentStreamEvent,
  CORE_POWER_PATH,
  ENVIRONMENT_STREAM_PATH,
  readEnvironmentStreamEvents,
  type EnvironmentProjectionState,
} from "@sigo/environment/contract";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect, useSyncExternalStore } from "react";

import { environmentKey, workbenchProof, type EnvironmentClient } from "./environment-api.ts";
import { localProjectionStreams, subscribeProjectionStreams } from "./local-projection-streams.ts";

/** 客户端流断链重连退避（仅负责客户端到 Companion / 中继传输层）。 */
const STREAM_RETRY_MIN_MS = 500;
const STREAM_RETRY_MAX_MS = 15_000;
/** 本机多窗口降级为快照模式时的刷新间隔（保护 HTTP/1.1 6 连接池）。 */
const MULTI_WINDOW_SNAPSHOT_MS = 5_000;
/** 最后一个订阅方卸载后保留连接的时间，避免重渲染/路由切换引发无谓断流。 */
const RELEASE_MS = 2_000;

export interface EnvironmentProjectionStoreState {
  readonly status: "connecting" | "ready" | "error" | "local_unauthorized";
  readonly projection: EnvironmentProjectionState | undefined;
  readonly updatedAt: number;
  readonly errorUpdatedAt: number;
  readonly error: unknown;
  readonly streamDisconnected: boolean;
  readonly recoveries: number;
}

const INITIAL_STATE: EnvironmentProjectionStoreState = {
  status: "connecting",
  projection: undefined,
  updatedAt: 0,
  errorUpdatedAt: 0,
  error: null,
  streamDisconnected: false,
  recoveries: 0,
};

interface ProjectionStore {
  state: EnvironmentProjectionStoreState;
  listeners: Set<() => void>;
  controller: AbortController | undefined;
  releaseTimer: ReturnType<typeof setTimeout> | undefined;
  wakeCycle: AbortController | undefined;
  host: boolean;
  client: EnvironmentClient;
}

const stores = new Map<string, ProjectionStore>();

function isCoreDisconnected(projection: EnvironmentProjectionState | undefined): boolean {
  const state = projection?.localCore.state;
  return state === "reconnecting" || state === "unreachable";
}

function getStore(client: EnvironmentClient, host: boolean): ProjectionStore {
  const key = environmentKey(client.target);
  let store = stores.get(key);
  if (!store) {
    store = {
      state: INITIAL_STATE,
      listeners: new Set(),
      controller: undefined,
      releaseTimer: undefined,
      wakeCycle: undefined,
      host,
      client,
    };
    stores.set(key, store);
  } else {
    store.client = client;
    store.host = host;
  }
  return store;
}

function updateStore(
  store: ProjectionStore,
  updater: (current: EnvironmentProjectionStoreState) => EnvironmentProjectionStoreState,
): void {
  const next = updater(store.state);
  if (next === store.state) return;
  store.state = next;
  for (const listener of store.listeners) listener();
}

function pauseWithWake(ms: number, signal: AbortSignal, wake: AbortSignal): Promise<void> {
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

async function* decodeStreamChunks(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const reader = body.pipeThrough(new TextDecoderStream(), { signal }).getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function readSnapshotFallback(
  client: EnvironmentClient,
  signal: AbortSignal,
): Promise<EnvironmentProjectionState> {
  const proof =
    client.target.via === "relay" ? await workbenchProof(client, "directory", signal) : {};
  const reply = await client.api.post("/api/terminals", { json: proof, signal }).json();
  const directory = terminalDirectorySchema.parse(reply);
  const localCore = directory.coreStatus ?? {
    state: "connected" as const,
    generation: 1,
    freshness: directory.freshness ?? ("fresh" as const),
    lastSyncedAt: Date.now(),
  };
  return {
    revision: 1,
    generation: localCore.generation,
    directory,
    localCore,
    machines: [],
  };
}

async function followProjection(store: ProjectionStore, signal: AbortSignal): Promise<void> {
  let attempt = 0;

  while (!signal.aborted) {
    const client = store.client;
    const snapshotOnly = !store.host && client.target.via === "local" && !localProjectionStreams();
    const cycle = new AbortController();
    store.wakeCycle = cycle;
    const reading = AbortSignal.any([signal, cycle.signal]);
    const unwatchPool =
      !store.host && client.target.via === "local"
        ? subscribeProjectionStreams(() => cycle.abort())
        : undefined;

    let resyncImmediate = false;
    try {
      if (snapshotOnly) {
        const snapshot = await readSnapshotFallback(client, reading);
        attempt = 0;
        const now = Date.now();
        updateStore(store, (current) => ({
          ...current,
          status: "ready",
          projection: snapshot,
          updatedAt: now,
          error: null,
          streamDisconnected: false,
          recoveries:
            isCoreDisconnected(current.projection) && !isCoreDisconnected(snapshot)
              ? current.recoveries + 1
              : current.recoveries,
        }));
        await pauseWithWake(MULTI_WINDOW_SNAPSHOT_MS, signal, cycle.signal);
        continue;
      }

      const proof =
        client.target.via === "relay" ? await workbenchProof(client, "directory", reading) : {};
      const response = await client.api.post(ENVIRONMENT_STREAM_PATH, {
        json: proof,
        signal: reading,
        timeout: false,
      });
      if (!response.body) throw new Error("Missing environment projection stream body.");

      for await (const event of readEnvironmentStreamEvents(
        decodeStreamChunks(response.body, reading),
      )) {
        if (signal.aborted) return;
        attempt = 0;
        const applied = applyEnvironmentStreamEvent(store.state.projection, event);
        if (applied.resyncRequired) {
          // 消费落后或跳号：立即断开并重连以从新快照收敛。
          resyncImmediate = true;
          break;
        }
        const nextProjection = applied.state;
        if (!nextProjection) continue;
        const now = Date.now();
        updateStore(store, (current) => {
          const recovered =
            (current.streamDisconnected || isCoreDisconnected(current.projection)) &&
            !isCoreDisconnected(nextProjection) &&
            current.projection !== undefined;
          return {
            status: "ready",
            projection: nextProjection,
            updatedAt: now,
            errorUpdatedAt: current.errorUpdatedAt,
            error: null,
            streamDisconnected: false,
            recoveries: recovered ? current.recoveries + 1 : current.recoveries,
          };
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (cycle.signal.aborted) continue;
      if (
        client.target.via === "local" &&
        error instanceof HTTPError &&
        error.response.status === 403
      ) {
        updateStore(store, (current) => ({
          ...current,
          status: "local_unauthorized",
          error,
          errorUpdatedAt: Date.now(),
          streamDisconnected: true,
        }));
        return;
      }
      const now = Date.now();
      updateStore(store, (current) => ({
        ...current,
        status: current.projection ? "ready" : "error",
        error,
        errorUpdatedAt: now,
        streamDisconnected: true,
      }));
    } finally {
      unwatchPool?.();
      if (store.wakeCycle === cycle) store.wakeCycle = undefined;
    }

    if (signal.aborted) return;
    if (resyncImmediate) {
      // 立即重连对齐新快照，重置本地状态让首帧无条件落地。
      attempt = 0;
      continue;
    }
    if (cycle.signal.aborted) continue;

    const delay = Math.min(STREAM_RETRY_MIN_MS * 2 ** attempt, STREAM_RETRY_MAX_MS);
    attempt += 1;
    const waitWake = new AbortController();
    store.wakeCycle = waitWake;
    await pauseWithWake(delay, signal, waitWake.signal);
    if (store.wakeCycle === waitWake) store.wakeCycle = undefined;
  }
}

function subscribeProjection(
  client: EnvironmentClient,
  host: boolean,
  listener: () => void,
): () => void {
  const store = getStore(client, host);
  store.listeners.add(listener);
  if (store.releaseTimer) {
    clearTimeout(store.releaseTimer);
    store.releaseTimer = undefined;
  }
  if (!store.controller) {
    const controller = new AbortController();
    store.controller = controller;
    void followProjection(store, controller.signal);
  }
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size > 0 || !store.controller) return;
    store.releaseTimer = setTimeout(() => {
      if (store.listeners.size > 0) return;
      store.controller?.abort();
      store.controller = undefined;
      store.wakeCycle?.abort();
      store.wakeCycle = undefined;
      store.releaseTimer = undefined;
      store.state = INITIAL_STATE;
    }, RELEASE_MS);
  };
}

/** 读取已缓存的实时环境投影（供路由/场景预热在不发起 `/api/terminals` 的情况下复用）。 */
export function getCachedEnvironmentProjection(
  client: EnvironmentClient,
): EnvironmentProjectionState | undefined {
  return stores.get(environmentKey(client.target))?.state.projection;
}

/** 立即触发重连/复核：唤醒流重连退避，并在本机 core 失联时通知 Companion 立即主动复核。 */
export async function reconnectEnvironmentProjection(client: EnvironmentClient): Promise<void> {
  const store = stores.get(environmentKey(client.target));
  if (client.target.via === "local" && isCoreDisconnected(store?.state.projection)) {
    await client.api
      .post(CORE_POWER_PATH, { json: { event: "resume", at: Date.now() } })
      .catch(() => undefined);
  }
  store?.wakeCycle?.abort();
}

/**
 * 订阅统一环境投影流（`/api/environment/stream`）并将最新目录同步到 React Query 缓存。
 * 桌面工作台默认启用，不再对本机做周期性 `/api/terminals` 轮询。
 */
export function useEnvironmentProjection(
  client: EnvironmentClient,
  host: boolean,
  enabled: boolean,
): EnvironmentProjectionStoreState {
  const queryClient = useQueryClient();
  const identity = environmentKey(client.target);
  const state = useSyncExternalStore(
    (listener) => (enabled ? subscribeProjection(client, host, listener) : () => undefined),
    () => (enabled ? getStore(client, host).state : INITIAL_STATE),
  );

  useEffect(() => {
    if (!enabled) return;
    if (state.status === "local_unauthorized") {
      queryClient.setQueryData(["environment", "terminals", identity], {
        kind: "local_unauthorized",
      });
      return;
    }
    if (state.projection) {
      queryClient.setQueryData(["environment", "terminals", identity], {
        kind: "directory",
        directory: state.projection.directory,
      });
    }
  }, [enabled, identity, queryClient, state.projection, state.status]);

  return state;
}

/** 仅用于单测：清空所有模块级投影 store 并中止残留流。 */
export function resetEnvironmentProjectionStores(): void {
  for (const store of stores.values()) {
    if (store.releaseTimer) clearTimeout(store.releaseTimer);
    store.controller?.abort();
    store.wakeCycle?.abort();
  }
  stores.clear();
}
