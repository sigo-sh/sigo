import { useSyncExternalStore } from "react";
import { createStore, del, get, set, type UseStore } from "idb-keyval";

import type { Network } from "@sigla/shared-kernel";

/**
 * 本机的设备会话（ADR-0207 §6）：扫码兑换出的 users 会话 refresh token + 配对的 master 地址 + 设备 agent 名。
 * 只持久化 refresh token（ADR-0249）：短期 access token 只在 users 会话 controller 内存（`webUserSession`）。
 * 存 IndexedDB，按网络一份（一台设备一次只登一个 master，切账户 = 重新扫码）。agent 私钥另存（`agentKeyStorage`，
 * AES-GCM 包裹，持久键按会话）。
 *
 * 加载是异步的：首帧 `loading`，壳据此显示中性加载而不是闪「Log in」。
 */
export interface DeviceSessionRecord {
  readonly version: 2;
  readonly apiOrigin: string;
  readonly network: Network;
  readonly sessionId: string;
  /** 轮换式 refresh token：每刷新一次换新的写回（ADR-0249）。 */
  readonly refreshToken: string;
  readonly userId: string;
  readonly client: "web" | "desktop";
  readonly walletAddress: string;
  readonly agentName: string;
  /** 本会话当前的设备 agent 地址：续期换新 key 后更新（用于区分「开启交易」与「续期」）。 */
  readonly agentAddress: string;
  /** 会话到期（= 设备 agent 有效期）：刷新不延长，手机签名续期才延。 */
  readonly expiresAt: number;
}

export type DeviceSessionState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly record: DeviceSessionRecord | null };

export interface DeviceSessionPersistence {
  read(key: string): Promise<unknown>;
  write(key: string, value: DeviceSessionRecord): Promise<void>;
  remove(key: string): Promise<void>;
}

function isRecord(value: unknown, network: Network): value is DeviceSessionRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<DeviceSessionRecord>;
  return (
    record.version === 2 &&
    record.network === network &&
    typeof record.apiOrigin === "string" &&
    typeof record.sessionId === "string" &&
    typeof record.refreshToken === "string" &&
    typeof record.userId === "string" &&
    (record.client === "web" || record.client === "desktop") &&
    typeof record.walletAddress === "string" &&
    typeof record.agentName === "string" &&
    typeof record.agentAddress === "string" &&
    typeof record.expiresAt === "number"
  );
}

export interface DeviceSessionStore {
  readonly getState: () => DeviceSessionState;
  readonly current: () => DeviceSessionRecord | null;
  readonly subscribe: (listener: () => void) => () => void;
  /** 读出本网络的会话（只读一次，重复调用复用同一次）；过期 / 不属于本 API 环境的丢弃。 */
  readonly load: () => Promise<void>;
  /** 落盘成功才生效（刷新即丢的会话不该被当作已登录）。 */
  readonly save: (record: DeviceSessionRecord) => Promise<void>;
  /** 改本会话的可变字段（续期 / refresh 轮换写回）；在途的写入也算数，不会被后一次改动用旧底稿盖掉。 */
  readonly update: (
    patch: Partial<Pick<DeviceSessionRecord, "expiresAt" | "agentAddress" | "refreshToken">>,
  ) => Promise<void>;
  /**
   * 重读持久层（同一浏览器别的标签页可能刚轮换过 refresh，ADR-0249 §4）：读到的是**同一条会话**的新记录就采用
   * 并发布，返回采用后的当前记录。读失败 / 别的会话 / 已被删 ⇒ 不动内存，照旧返回当前记录（会话的换与删走各自入口）。
   */
  readonly reload: () => Promise<DeviceSessionRecord | null>;
  /** 本地清除（退出 / 会话失效）；持久层删除失败也先在内存里清掉。 */
  readonly clear: () => Promise<void>;
}

export function createDeviceSessionStore(deps: {
  readonly persistence: DeviceSessionPersistence;
  readonly network: Network | (() => Network);
  readonly apiOrigin: string;
  readonly now: () => number;
}): DeviceSessionStore {
  let network: Network | undefined;
  function slot() {
    network ??= typeof deps.network === "function" ? deps.network() : deps.network;
    return { network, key: `sigla.deviceSession.${network}` };
  }
  let state: DeviceSessionState = { status: "loading" };
  const listeners = new Set<() => void>();
  const emit = (next: DeviceSessionState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const current = () => (state.status === "ready" ? state.record : null);
  let loading: Promise<void> | null = null;
  let revision = 0;
  /**
   * 最近一次写入意图（含还在落盘、尚未发布的）：`update` 以它为底稿。refresh 轮换写回与续期并发时，
   * 以已发布的旧记录为底稿会把刚轮换出的 refresh token 盖回旧的（旧 refresh 重放 = 判被盗）。
   */
  let latest: DeviceSessionRecord | null = null;
  let persistenceTail: Promise<unknown> = Promise.resolve();
  // 退出删除与新扫码写入必须串行，否则迟到的 IndexedDB 删除会抹掉新会话。
  function persist(task: () => Promise<void>): Promise<void> {
    const result = persistenceTail.then(task, task);
    persistenceTail = result.catch(() => undefined);
    return result;
  }

  async function read(): Promise<void> {
    const { network, key } = slot();
    const startedAt = revision;
    let value: unknown;
    try {
      value = await deps.persistence.read(key);
    } catch {
      value = undefined;
    }
    if (revision !== startedAt) return;
    const record =
      isRecord(value, network) && value.apiOrigin === deps.apiOrigin && value.expiresAt > deps.now()
        ? value
        : null;
    if (record === null && value !== undefined)
      await persist(() => deps.persistence.remove(key)).catch(() => undefined);
    // 读的过程中已经登录 / 退出过：以那次写入为准。
    if (revision === startedAt && state.status === "loading") {
      latest = record;
      emit({ status: "ready", record });
    }
  }

  return {
    getState: () => state,
    current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load() {
      loading ??= read();
      return loading;
    },
    async save(record) {
      const { key } = slot();
      const operation = ++revision;
      latest = record;
      await persist(() => deps.persistence.write(key, record));
      if (revision === operation) emit({ status: "ready", record });
    },
    async update(patch) {
      const { key } = slot();
      const record = latest ?? current();
      if (!record) return;
      const next = { ...record, ...patch };
      latest = next;
      const operation = ++revision;
      await persist(() => deps.persistence.write(key, next));
      if (revision === operation) emit({ status: "ready", record: next });
    },
    async reload() {
      const { network, key } = slot();
      // 排在本标签在途写入之后：读到的至少是自己最近一次落盘的结果。
      let value: unknown;
      await persist(async () => {
        value = await deps.persistence.read(key);
      }).catch(() => undefined);
      const base = latest ?? current();
      if (
        base !== null &&
        isRecord(value, network) &&
        value.sessionId === base.sessionId &&
        value.refreshToken !== base.refreshToken
      ) {
        latest = value;
        revision += 1;
        emit({ status: "ready", record: value });
      }
      return latest ?? current();
    },
    async clear() {
      const { key } = slot();
      revision += 1;
      latest = null;
      const removing = persist(() => deps.persistence.remove(key));
      emit({ status: "ready", record: null });
      await removing;
    },
  };
}

let indexedDbStore: UseStore | undefined;
function deviceSessionDb(): UseStore {
  // 独立 database：idb-keyval 的 createStore 一个 database 只建一个 object store（agent key 已占 "sigla"）。
  indexedDbStore ??= createStore("sigla-device-session", "sessions");
  return indexedDbStore;
}

export const indexedDbDeviceSessionPersistence: DeviceSessionPersistence = {
  read: (key) => get(key, deviceSessionDb()),
  write: (key, value) => set(key, value, deviceSessionDb()),
  remove: (key) => del(key, deviceSessionDb()),
};

export function useDeviceSessionState(store: DeviceSessionStore): DeviceSessionState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}
