// 活跃账户（ADR-0173 决策 1/2）—— 壳内唯一的已保存账户注册表单例 + read-identity bridge 用的薄门面。
//
// 冷启：注册表在**模块求值期**同步读一次（`getItemSync`，ADR-0141 决策 1 授权的那一处，不新增），首帧即有身份。
// mobile 只有本机账户（ADR-0182：助记词派生 / 导入私钥），身份就是活跃账户本身。读侧可订阅
// （快照未变时引用不变，供 useSyncExternalStore）。入列 / 切换 / 删除由账户切换命令编排（`accountSwitch.ts`），
// 本 store 只管读身份摘要与改昵称。
import type {
  AccountSource,
  SavedAccount,
  SavedAccountRegistry,
  SavedAccounts,
} from "@sigla/account";
import { activeSavedAccount, createSavedAccountRegistry } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import type { LoginMethod } from "./loginIdentity";
import { createSavedAccountStorage } from "./savedAccountStorage";

/** read-identity 归一要的活跃账户摘要：地址 + 进入方式。 */
export interface ActiveAccountIdentity {
  readonly address: Address;
  readonly loginMethod: LoginMethod;
}

/** 来源 → 展示用进入方式。 */
export function loginMethodOfSource(source: AccountSource): LoginMethod {
  switch (source.kind) {
    case "localSeed":
    case "importedKey":
      return "localWallet";
  }
}

export interface ActiveAccountStore {
  /** 列表快照（未变时同一引用）。 */
  readonly accounts: () => SavedAccounts;
  /** 活跃账户的身份摘要（无活跃账户 ⇒ `undefined`）；活跃账户未变时返回同一引用（useSyncExternalStore 快照契约）。 */
  readonly read: () => ActiveAccountIdentity | undefined;
  /** 起 / 改 / 清某个已保存账户的本机昵称（空 ⇒ 回落默认显示名，SIGLA-1439）。 */
  readonly rename: (address: Address, nickname: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createActiveAccountStore(registry: SavedAccountRegistry): ActiveAccountStore {
  const listeners = new Set<() => void>();
  // 身份摘要按活跃条目缓存：条目引用不变 ⇒ 摘要引用不变（列表别处变化不惊动读身份的订阅者）。
  let identityOf: SavedAccount | undefined;
  let identity: ActiveAccountIdentity | undefined;

  function read(): ActiveAccountIdentity | undefined {
    const active = activeSavedAccount(registry.snapshot());
    if (active !== identityOf) {
      identityOf = active;
      const next =
        active === undefined
          ? undefined
          : { address: active.address, loginMethod: loginMethodOfSource(active.source) };
      // 地址与进入方式都没变（只是时间戳 / 昵称刷新）⇒ 沿用旧引用。
      if (
        next === undefined ||
        identity === undefined ||
        next.address !== identity.address ||
        next.loginMethod !== identity.loginMethod
      ) {
        identity = next;
      }
    }
    return identity;
  }

  function notify(): void {
    for (const listener of listeners) listener();
  }

  registry.subscribe(notify);

  return {
    accounts: registry.snapshot,
    read,
    rename: registry.rename,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const savedAccountRegistry = createSavedAccountRegistry({
  store: createSavedAccountStorage(),
});

export const activeAccountStore = createActiveAccountStore(savedAccountRegistry);

/**
 * 冷启那一刻的活跃账户，**模块求值期同步读一次**（首帧即有身份的来源）。
 * 之后的写入不改这个常量：它代表「本次启动是不是从乐观身份起步的」，
 * 首页 guest 区块据此决定判错回落要不要淡入（ADR-0141 认下的代价 1）。
 */
export const restoredIdentityAtLaunch = activeAccountStore.read();

/**
 * 本次启动是不是从乐观身份起步的。为真时，首页 guest 区块的出现就是**乐观判错的回落**，
 * 该原位淡入而不是硬切（ADR-0141 认下的代价 1）；为假时是普通未登录冷启，行为与今日一致。
 */
export const launchedFromRestoredIdentity = restoredIdentityAtLaunch !== undefined;
