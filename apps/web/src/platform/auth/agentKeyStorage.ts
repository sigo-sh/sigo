import { createStore, del, get, update, type UseStore } from "idb-keyval";

import type { AgentKeyRecord, RemovableAgentKeyStorage } from "@sigla/account";
import { isAgentKeyRecord } from "@sigla/account/shell";

export interface IndexedDbKeyvalPort {
  del(key: string): Promise<void>;
  get(key: string): Promise<unknown>;
  update(key: string, updater: (value: unknown) => unknown): Promise<void>;
}

/**
 * IndexedDB 读取失败后可复用本 adapter 已缓存的 record；新建/替换 key 必须持久化成功，否则抛错。
 * 这样 approveAgent 永远不会批准一把只存在当前内存、刷新即丢的 key。
 * AES 包裹只降低被动 dump 风险，无法抵御能在页面执行任意 JS 的主动 XSS。
 */
export function createIndexedDbAgentKeyStorageWith(
  port: IndexedDbKeyvalPort,
): RemovableAgentKeyStorage {
  const memory = new Map<string, AgentKeyRecord>();
  let isPersistentAvailable = true;
  let persistenceError: Error | null = null;

  function markPersistenceUnavailable(error: unknown): Error {
    isPersistentAvailable = false;
    persistenceError = error instanceof Error ? error : new Error(String(error), { cause: error });
    return persistenceError;
  }

  function throwPersistenceError(): never {
    throw persistenceError ?? new Error("AgentKeyStorage: persistent storage unavailable");
  }

  return {
    async remove(key) {
      memory.delete(key);
      try {
        await port.del(key);
      } catch (error) {
        throw markPersistenceUnavailable(error);
      }
    },
    async get(key) {
      if (!isPersistentAvailable) return memory.get(key);
      try {
        const record = await port.get(key);
        if (!isAgentKeyRecord(record)) return undefined;
        memory.set(key, record);
        return record;
      } catch (error) {
        markPersistenceUnavailable(error);
        return memory.get(key);
      }
    },
    async update(key, updater) {
      if (!isPersistentAvailable) {
        throwPersistenceError();
      }

      let selected: AgentKeyRecord | undefined;
      try {
        await port.update(key, (value) => {
          selected = updater(isAgentKeyRecord(value) ? value : undefined);
          return selected;
        });
      } catch (error) {
        throw markPersistenceUnavailable(error);
      }
      if (!selected) {
        throw new Error("AgentKeyStorage: atomic update completed without selecting a record");
      }
      memory.set(key, selected);
      return selected;
    },
  };
}

let indexedDbStore: UseStore | undefined;

function getIndexedDbStore(): UseStore {
  indexedDbStore ??= createStore("sigla", "agent-keys");
  return indexedDbStore;
}

export const webAgentKeyStorage = createIndexedDbAgentKeyStorageWith({
  del: (key) => del(key, getIndexedDbStore()),
  get: (key) => get(key, getIndexedDbStore()),
  update: (key, updater) => update(key, updater, getIndexedDbStore()),
});
