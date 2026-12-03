import {
  computeEnvironmentStreamRetryDelay,
  DEFAULT_APPROVAL_POLL_MS,
  isLocalCoreDisconnected,
  pauseWithWake,
  reduceEnvironmentStreamEvent,
} from "@sigo/environment/client";
import {
  CORE_POWER_PATH,
  ENVIRONMENT_STREAM_PATH,
  readEnvironmentStreamEvents,
  type ClientTransportScope,
  type EnvironmentProjectionState,
} from "@sigo/environment/contract";
import { useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect, useSyncExternalStore } from "react";

import { getOrCreateDeviceKey } from "./device-key.ts";
import { environmentKey, proveDevice, type EnvironmentClient } from "./environment-api.ts";
import {
  startLocalStreamCoordinator,
  supportsLocalStreamCoordinator,
  type LocalStreamCoordinator,
  type SharedLocalProjectionState,
} from "./local-stream-leader.ts";
import {
  clearWaitingApproval,
  joinRemoteEnvironment,
  loadWaitingApproval,
  readApprovalStatus,
  remoteRefusal,
  type RemoteRefusal,
  type WaitingApproval,
} from "./remote-access.ts";

/** 最后一个订阅方卸载后保留连接的时间，避免重渲染/路由切换引发无谓断流。 */
const RELEASE_MS = 2_000;

export type EnvironmentProjectionStatus =
  | "connecting"
  | "ready"
  | "error"
  | "local_unauthorized"
  | "approval"
  | "refused"
  | "disconnected";

export interface EnvironmentProjectionStoreState {
  readonly status: EnvironmentProjectionStatus;
  readonly transportScope: ClientTransportScope;
  readonly coreUnavailable: boolean;
  readonly projection: EnvironmentProjectionState | undefined;
  readonly approval:
    | { readonly waiting: WaitingApproval; readonly environmentName: string }
    | undefined;
  readonly refusal: RemoteRefusal | undefined;
  readonly updatedAt: number;
  readonly errorUpdatedAt: number;
  readonly disconnectedAt: number;
  readonly error: unknown;
  readonly streamDisconnected: boolean;
  readonly retryAttempt: number;
  readonly nextRetryAt: number | null;
  readonly recoveries: number;
  readonly renewing: boolean;
}

const INITIAL_STATE: EnvironmentProjectionStoreState = {
  status: "connecting",
  transportScope: "reconnecting",
  coreUnavailable: false,
  projection: undefined,
  approval: undefined,
  refusal: undefined,
  updatedAt: 0,
  errorUpdatedAt: 0,
  disconnectedAt: 0,
  error: null,
  streamDisconnected: false,
  retryAttempt: 0,
  nextRetryAt: null,
  recoveries: 0,
  renewing: false,
};

interface ProjectionStore {
  state: EnvironmentProjectionStoreState;
  listeners: Set<() => void>;
  controller: AbortController | undefined;
  coordinator: LocalStreamCoordinator | undefined;
  releaseTimer: ReturnType<typeof setTimeout> | undefined;
  activeCycle: AbortController | undefined;
  sleepWake: AbortController | undefined;
  dialing: boolean;
  wakePending: boolean;
  resetBackoff: boolean;
  host: boolean;
  client: EnvironmentClient;
}

const stores = new Map<string, ProjectionStore>();
const signedOut = new Set<string>();
const renewingListeners = new Set<() => void>();
let renewingCount = 0;
let storeSnapshotVersion = 0;

function notifyRenewing(): void {
  let count = 0;
  for (const store of stores.values()) {
    if (store.state.renewing) count += 1;
  }
  if (count === renewingCount) return;
  renewingCount = count;
  for (const listener of renewingListeners) listener();
}

export function isEnvironmentSignedOut(client: EnvironmentClient): boolean {
  return signedOut.has(environmentKey(client.target));
}

/** 渲染期纯只读快照读取：不创建或修改外部 store。 */
function readStoreState(client: EnvironmentClient): EnvironmentProjectionStoreState {
  return stores.get(environmentKey(client.target))?.state ?? INITIAL_STATE;
}

/** 同步已有 store 的 client/host 绑定（仅在 subscribe/effect 中调用，绝不在渲染期调用）。 */
function syncStoreBinding(client: EnvironmentClient, host: boolean): void {
  const existing = stores.get(environmentKey(client.target));
  if (!existing) return;
  existing.client = client;
  existing.host = host;
}

function getStore(client: EnvironmentClient, host: boolean): ProjectionStore {
  const key = environmentKey(client.target);
  let store = stores.get(key);
  if (!store) {
    store = {
      state: INITIAL_STATE,
      listeners: new Set(),
      controller: undefined,
      coordinator: undefined,
      releaseTimer: undefined,
      activeCycle: undefined,
      sleepWake: undefined,
      dialing: false,
      wakePending: false,
      resetBackoff: false,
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

function toSharedLocalState(
  state: EnvironmentProjectionStoreState,
): SharedLocalProjectionState | undefined {
  if (
    state.status !== "connecting" &&
    state.status !== "ready" &&
    state.status !== "error" &&
    state.status !== "local_unauthorized"
  ) {
    return undefined;
  }
  return {
    status: state.status,
    transportScope: state.transportScope,
    coreUnavailable: state.coreUnavailable,
    ...(state.projection !== undefined && { projection: state.projection }),
    updatedAt: state.updatedAt,
    errorUpdatedAt: state.errorUpdatedAt,
    disconnectedAt: state.disconnectedAt,
    errorMessage: state.error instanceof Error ? state.error.message : null,
    streamDisconnected: state.streamDisconnected,
    retryAttempt: state.retryAttempt,
    nextRetryAt: state.nextRetryAt,
    recoveries: state.recoveries,
  };
}

function updateStore(
  store: ProjectionStore,
  updater: (current: EnvironmentProjectionStoreState) => EnvironmentProjectionStoreState,
  broadcast = true,
): void {
  const next = updater(store.state);
  if (next === store.state) return;
  const renewingChanged = next.renewing !== store.state.renewing;
  store.state = next;
  storeSnapshotVersion += 1;
  if (broadcast && store.coordinator) {
    const shared = toSharedLocalState(next);
    if (shared) store.coordinator.broadcast(shared);
  }
  if (renewingChanged) notifyRenewing();
  for (const listener of store.listeners) listener();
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

async function isCoreUnavailableResponse(error: unknown): Promise<boolean> {
  if (!(error instanceof HTTPError) || error.response.status !== 503) return false;
  const body: unknown = await error.response
    .clone()
    .json()
    .catch(() => undefined);
  return (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    body.error === "core_unavailable"
  );
}

function isHttpStatus(error: unknown, status: number): boolean {
  return error instanceof HTTPError && error.response.status === status;
}

type RelayJoinOutcome =
  | { readonly kind: "joined" }
  | {
      readonly kind: "approval";
      readonly waiting: WaitingApproval;
      readonly environmentName: string;
    }
  | { readonly kind: "refused"; readonly reason: RemoteRefusal };

async function resolveRelayAccess(
  client: EnvironmentClient,
  key: CryptoKeyPair,
  signal: AbortSignal,
): Promise<RelayJoinOutcome> {
  const remote = client.target;
  if (remote.via !== "relay" || !client.connection) {
    throw new Error("Missing remote environment connection.");
  }
  const waiting = loadWaitingApproval(remote);
  if (waiting) {
    const status = await readApprovalStatus(client, signal);
    if (status.state === "approved") {
      clearWaitingApproval(remote);
      return { kind: "joined" };
    }
    if (status.state === "pending") {
      const { name } = await client.connection.environment();
      return {
        kind: "approval",
        waiting: { ...waiting, expiresAt: status.expiresAt },
        environmentName: name,
      };
    }
    if (status.state === "denied") {
      // 保留本标签页的等待记录，刷新后仍查 `/api/approval` 并展示「已拒绝」，避免回退到 `/api/grant` 误报 `device_revoked`。
      return { kind: "refused", reason: "approval_denied" };
    }
    clearWaitingApproval(remote);
  }
  try {
    const pending = await joinRemoteEnvironment(client, key, signal);
    if (pending) {
      const { name } = await client.connection.environment();
      return { kind: "approval", waiting: pending, environmentName: name };
    }
    return { kind: "joined" };
  } catch (error) {
    const reason = remoteRefusal(error);
    if (reason) return { kind: "refused", reason };
    throw error;
  }
}

function setRefused(store: ProjectionStore, reason: RemoteRefusal, error: unknown): void {
  updateStore(store, (current) => ({
    ...current,
    status: "refused",
    transportScope: "unauthorized",
    coreUnavailable: false,
    projection: undefined,
    approval: undefined,
    refusal: reason,
    error,
    errorUpdatedAt: Date.now(),
    streamDisconnected: true,
    retryAttempt: 0,
    nextRetryAt: null,
    renewing: false,
  }));
}

function setLocalUnauthorized(store: ProjectionStore, error: unknown): void {
  updateStore(store, (current) => ({
    ...current,
    status: "local_unauthorized",
    transportScope: "unauthorized",
    coreUnavailable: false,
    projection: undefined,
    approval: undefined,
    refusal: undefined,
    error,
    errorUpdatedAt: Date.now(),
    streamDisconnected: true,
    retryAttempt: 0,
    nextRetryAt: null,
    renewing: false,
  }));
}

async function openProjectionStream(
  client: EnvironmentClient,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
  const proof =
    client.target.via === "relay"
      ? await proveDevice(client, "directory", await getOrCreateDeviceKey(client.keyScope), signal)
      : {};
  const response = await client.api.post(ENVIRONMENT_STREAM_PATH, {
    json: proof,
    signal,
    timeout: false,
  });
  if (!response.body) throw new Error("Missing environment projection stream body.");
  return response.body;
}

async function followProjection(store: ProjectionStore, signal: AbortSignal): Promise<void> {
  let attempt = 0;
  let justJoined = false;

  while (!signal.aborted) {
    const client = store.client;
    const identity = environmentKey(client.target);
    if (signedOut.has(identity)) {
      updateStore(store, (current) => ({
        ...current,
        status: "disconnected",
        transportScope: "unauthorized",
        coreUnavailable: false,
        projection: undefined,
        approval: undefined,
        refusal: undefined,
        streamDisconnected: true,
        retryAttempt: 0,
        nextRetryAt: null,
        renewing: false,
      }));
      return;
    }

    if (store.resetBackoff) {
      attempt = 0;
      store.resetBackoff = false;
    }
    store.wakePending = false;
    const cycle = new AbortController();
    store.activeCycle = cycle;
    const reading = AbortSignal.any([signal, cycle.signal]);

    let resyncImmediate = false;
    let streamClosedCleanly = false;
    try {
      store.dialing = true;
      let body: ReadableStream<Uint8Array<ArrayBuffer>>;
      try {
        body = await openProjectionStream(client, reading);
      } finally {
        store.dialing = false;
      }
      justJoined = false;

      for await (const event of readEnvironmentStreamEvents(decodeStreamChunks(body, reading))) {
        if (signal.aborted) return;
        attempt = 0;
        const reduced = reduceEnvironmentStreamEvent(store.state.projection, event, {
          hadDisconnection: store.state.streamDisconnected || store.state.coreUnavailable,
        });
        if (reduced.kind === "resync") {
          resyncImmediate = true;
          break;
        }
        const nextProjection = reduced.state;
        const now = Date.now();
        updateStore(store, (current) => {
          const recovered = reduced.recovered && current.projection !== undefined;
          return {
            status: "ready",
            transportScope: "connected",
            coreUnavailable: false,
            projection: nextProjection,
            approval: undefined,
            refusal: undefined,
            updatedAt: now,
            errorUpdatedAt: current.errorUpdatedAt,
            disconnectedAt: 0,
            error: null,
            streamDisconnected: false,
            retryAttempt: 0,
            nextRetryAt: null,
            recoveries: recovered ? current.recoveries + 1 : current.recoveries,
            renewing: false,
          };
        });
      }
      if (!signal.aborted && !cycle.signal.aborted && !resyncImmediate) {
        streamClosedCleanly = true;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (cycle.signal.aborted) continue;

      if (client.target.via === "local" && isHttpStatus(error, 403)) {
        setLocalUnauthorized(store, error);
        return;
      }

      let failure: unknown = error;
      if (client.target.via === "relay") {
        const refusal = remoteRefusal(failure);
        if (refusal) {
          setRefused(store, refusal, failure);
          return;
        }
        if (isHttpStatus(failure, 403)) {
          setRefused(store, "grant_rejected", failure);
          return;
        }
        if (isHttpStatus(failure, 401)) {
          if (justJoined) {
            setRefused(store, "grant_rejected", failure);
            return;
          }
          const outcome = await handleRelayUnauthorized(store, client, signal, cycle.signal);
          if (signal.aborted) return;
          if (cycle.signal.aborted) continue;
          if (outcome === "stop") return;
          if (outcome === "joined") {
            justJoined = true;
            attempt = 0;
            continue;
          }
          if (outcome === "retry-approval") {
            attempt = 0;
            continue;
          }
          // 换会话过程中遇到临时网络失败，落回下方统一传输退避。
          failure = outcome.error;
        }
      }

      const coreUnavailable = await isCoreUnavailableResponse(failure);
      const delay = computeEnvironmentStreamRetryDelay(attempt);
      const now = Date.now();
      const nextRetryAt = now + delay;
      const transportScope: ClientTransportScope = coreUnavailable
        ? "connected"
        : client.target.via === "local"
          ? "companion_unavailable"
          : "relay_disconnected";

      updateStore(store, (current) => ({
        ...current,
        status: current.projection ? "ready" : "error",
        transportScope,
        coreUnavailable,
        error: failure,
        errorUpdatedAt: now,
        disconnectedAt: current.disconnectedAt || now,
        streamDisconnected: !coreUnavailable,
        retryAttempt: attempt + 1,
        nextRetryAt,
        renewing: false,
      }));

      attempt += 1;
      if (store.wakePending || store.resetBackoff) {
        store.wakePending = false;
        if (store.resetBackoff) {
          attempt = 0;
          store.resetBackoff = false;
        }
        continue;
      }
      const waitWake = new AbortController();
      store.sleepWake = waitWake;
      await pauseWithWake(delay, signal, waitWake.signal);
      if (store.sleepWake === waitWake) store.sleepWake = undefined;
      store.wakePending = false;
      if (store.resetBackoff) {
        attempt = 0;
        store.resetBackoff = false;
      }
      continue;
    } finally {
      store.dialing = false;
      if (store.activeCycle === cycle) store.activeCycle = undefined;
    }

    if (signal.aborted) return;
    if (resyncImmediate || streamClosedCleanly) {
      // 消费跳号或服务端干净结束流（含 Access 撤销）：立即重连以立刻收敛或识别授权失效。
      attempt = 0;
      continue;
    }
    if (cycle.signal.aborted) continue;
  }
}

async function handleRelayUnauthorized(
  store: ProjectionStore,
  client: EnvironmentClient,
  signal: AbortSignal,
  cycleSignal: AbortSignal,
): Promise<
  "joined" | "retry-approval" | "stop" | { readonly kind: "error"; readonly error: unknown }
> {
  const reading = AbortSignal.any([signal, cycleSignal]);
  updateStore(store, (current) => ({ ...current, renewing: true }));
  try {
    const key = await getOrCreateDeviceKey(client.keyScope);
    const outcome = await resolveRelayAccess(client, key, reading);
    if (reading.aborted) return "stop";
    if (outcome.kind === "refused") {
      setRefused(store, outcome.reason, null);
      return "stop";
    }
    if (outcome.kind === "approval") {
      updateStore(store, (current) => ({
        ...current,
        status: "approval",
        transportScope: "unauthorized",
        coreUnavailable: false,
        projection: undefined,
        approval: { waiting: outcome.waiting, environmentName: outcome.environmentName },
        refusal: undefined,
        updatedAt: Date.now(),
        error: null,
        streamDisconnected: true,
        retryAttempt: 0,
        nextRetryAt: null,
        renewing: false,
      }));
      const waitWake = new AbortController();
      store.sleepWake = waitWake;
      await pauseWithWake(
        DEFAULT_APPROVAL_POLL_MS,
        signal,
        AbortSignal.any([cycleSignal, waitWake.signal]),
      );
      if (store.sleepWake === waitWake) store.sleepWake = undefined;
      return "retry-approval";
    }
    return "joined";
  } catch (error) {
    if (reading.aborted) return "stop";
    const refusal = remoteRefusal(error);
    if (refusal) {
      setRefused(store, refusal, error);
      return "stop";
    }
    updateStore(store, (current) => ({ ...current, renewing: false }));
    return { kind: "error", error };
  }
}

function startStoreLoop(store: ProjectionStore): void {
  if (store.controller || store.coordinator) return;
  const { client, host } = store;

  // 本机浏览器多标签页使用同源独占锁 + BroadcastChannel 共享唯一一条流，保护 HTTP/1.1 6 连接池。
  if (!host && client.target.via === "local" && supportsLocalStreamCoordinator()) {
    store.coordinator = startLocalStreamCoordinator(client.target.environmentId, {
      onBecomeLeader(leaderSignal) {
        if (store.controller) store.controller.abort();
        const controller = new AbortController();
        store.controller = controller;
        const combined = AbortSignal.any([leaderSignal, controller.signal]);
        void followProjection(store, combined).finally(() => {
          if (store.controller === controller) store.controller = undefined;
        });
      },
      onRemoteState(shared) {
        updateStore(
          store,
          (current) => ({
            ...current,
            status: shared.status,
            transportScope: shared.transportScope,
            coreUnavailable: shared.coreUnavailable,
            projection: shared.projection,
            updatedAt: shared.updatedAt,
            errorUpdatedAt: shared.errorUpdatedAt,
            disconnectedAt: shared.disconnectedAt,
            error: shared.errorMessage ? new Error(shared.errorMessage) : null,
            streamDisconnected: shared.streamDisconnected,
            retryAttempt: shared.retryAttempt,
            nextRetryAt: shared.nextRetryAt,
            recoveries: shared.recoveries,
          }),
          false,
        );
      },
      onReconnectRequest() {
        restartOrWakeStore(store);
      },
      getCurrentState() {
        return toSharedLocalState(store.state);
      },
    });
    return;
  }

  const controller = new AbortController();
  store.controller = controller;
  void followProjection(store, controller.signal).finally(() => {
    if (store.controller === controller) store.controller = undefined;
  });
}

function stopStoreLoop(store: ProjectionStore): void {
  store.coordinator?.dispose();
  store.coordinator = undefined;
  store.controller?.abort();
  store.controller = undefined;
  store.activeCycle?.abort();
  store.activeCycle = undefined;
  store.sleepWake?.abort();
  store.sleepWake = undefined;
  store.dialing = false;
  store.wakePending = false;
  store.resetBackoff = false;
}

function wakeStoreBackoff(store: ProjectionStore, resetBackoff: boolean): void {
  if (resetBackoff) store.resetBackoff = true;
  if (store.sleepWake) {
    store.sleepWake.abort();
    return;
  }
  if (store.controller) {
    store.wakePending = true;
  }
}

function restartOrWakeStore(store: ProjectionStore, options: { force?: boolean } = {}): void {
  if (store.controller) {
    store.resetBackoff = true;
    if (store.sleepWake) {
      store.sleepWake.abort();
      return;
    }
    if (options.force && !store.dialing) {
      store.activeCycle?.abort();
      return;
    }
    store.wakePending = true;
    return;
  }
  if (store.listeners.size > 0) {
    startStoreLoop(store);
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
  startStoreLoop(store);
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size > 0) return;
    store.releaseTimer = setTimeout(() => {
      if (store.listeners.size > 0) return;
      stopStoreLoop(store);
      store.releaseTimer = undefined;
      store.state = INITIAL_STATE;
      notifyRenewing();
    }, RELEASE_MS);
  };
}

/** 读取已缓存的实时环境投影（供路由/场景预热在不发起 `/api/terminals` 的情况下复用）。 */
export function getCachedEnvironmentProjection(
  client: EnvironmentClient,
): EnvironmentProjectionState | undefined {
  return stores.get(environmentKey(client.target))?.state.projection;
}

/** 标记电脑已由用户主动退出：立即终止环境投影流、清空受保护目录并停止自动重连。 */
export function markEnvironmentSignedOut(client: EnvironmentClient): void {
  const identity = environmentKey(client.target);
  signedOut.add(identity);
  const store = stores.get(identity);
  if (!store) return;
  stopStoreLoop(store);
  updateStore(store, (current) => ({
    ...current,
    status: "disconnected",
    transportScope: "unauthorized",
    coreUnavailable: false,
    projection: undefined,
    approval: undefined,
    refusal: undefined,
    error: null,
    streamDisconnected: true,
    retryAttempt: 0,
    nextRetryAt: null,
    renewing: false,
  }));
}

/** 解除退出标记并把投影置回连接中，等外部授权完成后再启动统一环境投影流。 */
export function clearEnvironmentSignedOut(client: EnvironmentClient): void {
  const identity = environmentKey(client.target);
  signedOut.delete(identity);
  const store = stores.get(identity);
  if (!store) return;
  updateStore(store, (current) => ({
    ...current,
    status: "connecting",
    transportScope: "reconnecting",
    refusal: undefined,
    approval: undefined,
    error: null,
  }));
}

/**
 * 显式触发重连/复核（用户点「立即重连」/「重试」或侧栏被拒后重试）：
 * - 本机 core 失联时先通知 Companion 主动复核；
 * - 若流已因被拒/授权失效停下，则重启订阅循环。
 */
export async function reconnectEnvironmentProjection(
  client: EnvironmentClient,
  options: { force?: boolean } = {},
): Promise<void> {
  const identity = environmentKey(client.target);
  const store = stores.get(identity);
  if (options.force) signedOut.delete(identity);
  if (client.target.via === "local" && isLocalCoreDisconnected(store?.state.projection)) {
    await client.api
      .post(CORE_POWER_PATH, { json: { event: "resume", at: Date.now() } })
      .catch(() => undefined);
  }
  if (!store) return;
  if (store.coordinator) {
    store.coordinator.requestReconnect();
    return;
  }
  if (options.force && !store.controller) {
    updateStore(store, (current) => ({
      ...current,
      status: current.projection ? "ready" : "connecting",
      transportScope: "reconnecting",
      refusal: undefined,
      error: null,
    }));
    startStoreLoop(store);
    return;
  }
  restartOrWakeStore(store, options);
}

/**
 * 单窗格终端流结束时的非破坏性探测：
 * - 只有环境流本身已处于断开/等待退避态时才唤醒重连；
 * - 仅唤醒退避休眠，不打断已在进行中的建连请求；环境流健康连通时绝不掐断完好的 `/api/environment/stream`。
 */
export function probeEnvironmentProjection(client: EnvironmentClient): void {
  const store = stores.get(environmentKey(client.target));
  if (!store) return;
  const { streamDisconnected, status, coreUnavailable } = store.state;
  if (streamDisconnected || coreUnavailable || status === "error") {
    if (store.coordinator) store.coordinator.requestReconnect();
    else wakeStoreBackoff(store, false);
  }
}

/** 是否有任意远程环境正在换取新 AccessSession（供终端重连按钮排队）。 */
export function useAnyEnvironmentRenewing(): boolean {
  return (
    useSyncExternalStore(
      (listener) => {
        renewingListeners.add(listener);
        return () => {
          renewingListeners.delete(listener);
        };
      },
      () => renewingCount,
    ) > 0
  );
}

/**
 * 订阅统一环境投影流（`/api/environment/stream`）并将最新状态同步到 React Query 缓存。
 * 桌面、本机浏览器与经中继的受信 Web 客户端均走此入口，不再做周期性 `/api/terminals` 轮询。
 */
export function useEnvironmentProjection(
  client: EnvironmentClient | undefined,
  host: boolean,
  enabled: boolean,
): EnvironmentProjectionStoreState {
  const queryClient = useQueryClient();
  const active = Boolean(client) && enabled;
  const identity = client ? environmentKey(client.target) : "";
  const state = useSyncExternalStore(
    (listener) =>
      active && client ? subscribeProjection(client, host, listener) : () => undefined,
    () => (active && client ? readStoreState(client) : INITIAL_STATE),
    () => INITIAL_STATE,
  );

  useEffect(() => {
    if (active && client) syncStoreBinding(client, host);
  }, [active, client, host]);

  useEffect(() => {
    if (!active || !identity) return;
    const key = ["environment", "terminals", identity];
    if (state.status === "local_unauthorized") {
      queryClient.setQueryData(key, { kind: "local_unauthorized" });
      return;
    }
    if (state.status === "refused" && state.refusal) {
      queryClient.setQueryData(key, { kind: "refused", reason: state.refusal });
      return;
    }
    if (state.status === "approval" && state.approval) {
      queryClient.setQueryData(key, {
        kind: "approval",
        waiting: state.approval.waiting,
        environmentName: state.approval.environmentName,
      });
      return;
    }
    if (state.status === "disconnected") {
      queryClient.setQueryData(key, { kind: "disconnected" });
      return;
    }
    if (state.projection) {
      queryClient.setQueryData(key, {
        kind: "directory",
        directory: state.projection.directory,
      });
    }
  }, [
    active,
    identity,
    queryClient,
    state.approval,
    state.projection,
    state.refusal,
    state.status,
  ]);

  return state;
}

/** 批量订阅多台电脑的统一环境投影流（供侧栏与主区共享同一份流，零重复连接与轮询）。 */
export function useEnvironmentProjections(
  entries: readonly { client: EnvironmentClient; host: boolean; enabled: boolean }[],
): readonly EnvironmentProjectionStoreState[] {
  // 订阅标量版本号，确保 useSyncExternalStore 的 getSnapshot 纯只读且引用恒等，不修改任何外部 Map。
  useSyncExternalStore(
    (listener) => {
      const stops = entries
        .filter((entry) => entry.enabled)
        .map(({ client, host }) => subscribeProjection(client, host, listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    () => storeSnapshotVersion,
    () => 0,
  );

  useEffect(() => {
    for (const entry of entries) {
      if (entry.enabled) syncStoreBinding(entry.client, entry.host);
    }
  }, [entries]);

  return entries.map(({ client, enabled }) => (enabled ? readStoreState(client) : INITIAL_STATE));
}

/** 仅用于单测：清空所有模块级投影 store 并中止残留流。 */
export function resetEnvironmentProjectionStores(): void {
  for (const store of stores.values()) {
    if (store.releaseTimer) clearTimeout(store.releaseTimer);
    stopStoreLoop(store);
  }
  stores.clear();
  signedOut.clear();
  storeSnapshotVersion += 1;
  renewingCount = 0;
}
