/**
 * 已保存账户注册表（ADR-0173 决策 1/2）——列表 + 活跃账户指针的单一持有者。React-free。
 *
 * 列表规则全在 `domain/saved-accounts/savedAccount`，本层只做三件事：经 `SavedAccountStore` port 同步取回 / 落盘、
 * 维护内存快照、通知订阅者（快照未变时引用不变，满足 useSyncExternalStore 契约）。
 *
 * **同步**读是刻意的：冷启首帧要从列表恢复活跃账户身份（不闪登录），壳的 KV 适配器走同步变体
 * （mobile = `expo-sqlite/kv-store` 的 `getItemSync`，ADR-0125 / ADR-0141 已授权的那一处同步读）。
 * 底座读写任何失败都退化成「没有列表 / 本次运行以内存为准」——这条路径在 boot 上，绝不能让 App 起不来。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  activateSavedAccount,
  addSavedAccount,
  EMPTY_SAVED_ACCOUNTS,
  hideSavedAccount,
  normalizeSavedAccounts,
  removeSavedAccounts,
  renameSavedAccount,
  unhideSavedAccount,
  type AddSavedAccountOutcome,
  type HideSavedAccountOutcome,
  type SavedAccountEntry,
  type SavedAccounts,
} from "../../domain/saved-accounts/savedAccount";

/**
 * 已保存账户存储 port（壳适配：mobile = kv-store）。只存列表元数据与活跃指针，**不含凭据、不含金融数值**。
 * 存储格式的演进（解码、丢弃已不支持的条目）归适配器的 `load` 内部消化。
 */
export interface SavedAccountStore {
  /** 同步读回；无记录 / 脏数据回 `undefined`。可抛（注册表兜住）。 */
  readonly load: () => SavedAccounts | undefined;
  /** 同步落盘。可抛（注册表兜住：只损失下次冷启的恢复）。 */
  readonly save: (state: SavedAccounts) => void;
}

export interface SavedAccountRegistry {
  /** 当前快照；未变时返回同一引用。首次调用时从存储同步取回。 */
  readonly snapshot: () => SavedAccounts;
  /** 添加账户（规则见 `addSavedAccount`）。 */
  readonly add: (entry: SavedAccountEntry) => AddSavedAccountOutcome;
  /** 切换落定：设为活跃并刷新「最近使用」（规则见 `activateSavedAccount`）。地址不在列表 ⇒ `false`。 */
  readonly activate: (address: Address) => boolean;
  /** 从本机移除一批（单个 = 一个元素）：活跃指针一步落到存活账户，不经过同批兄弟（规则见 `removeSavedAccounts`）。 */
  readonly removeMany: (addresses: readonly Address[]) => void;
  /** 起 / 改 / 清本机昵称（规则见 `renameSavedAccount`）。 */
  readonly rename: (address: Address, nickname: string) => void;
  /** 隐藏一个助记词派生账户（规则见 `hideSavedAccount`）；隐藏活跃账户时指针一并落位。 */
  readonly hide: (address: Address) => HideSavedAccountOutcome;
  /** 取消隐藏（规则见 `unhideSavedAccount`）；活跃指针不动。 */
  readonly unhide: (address: Address) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface SavedAccountRegistryDeps {
  readonly store: SavedAccountStore;
  /** 时钟（epoch ms），测试注入。 */
  readonly now?: () => number;
}

export function createSavedAccountRegistry({
  store,
  now = Date.now,
}: SavedAccountRegistryDeps): SavedAccountRegistry {
  const listeners = new Set<() => void>();
  let current: SavedAccounts | undefined;

  function snapshot(): SavedAccounts {
    if (current === undefined) {
      let loaded: SavedAccounts | undefined;
      try {
        loaded = store.load();
      } catch {
        loaded = undefined;
      }
      current = loaded === undefined ? EMPTY_SAVED_ACCOUNTS : normalizeSavedAccounts(loaded);
    }
    return current;
  }

  function commit(next: SavedAccounts): void {
    if (next === snapshot()) return;
    current = next;
    try {
      store.save(next);
    } catch {
      // 写失败只损失下次冷启的恢复，不该冒泡打断添加 / 切换 / 移除；本次运行以内存为准。
    }
    for (const listener of listeners) listener();
  }

  return {
    snapshot,
    add(entry) {
      const result = addSavedAccount(snapshot(), entry, now());
      commit(result.state);
      return result.outcome;
    },
    activate(address) {
      const before = snapshot();
      const next = activateSavedAccount(before, address, now());
      if (next === before) return false;
      commit(next);
      return true;
    },
    removeMany(addresses) {
      commit(removeSavedAccounts(snapshot(), addresses));
    },
    rename(address, nickname) {
      commit(renameSavedAccount(snapshot(), address, nickname));
    },
    hide(address) {
      const result = hideSavedAccount(snapshot(), address);
      commit(result.state);
      return result.outcome;
    },
    unhide(address) {
      commit(unhideSavedAccount(snapshot(), address));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
