// 已保存账户存储 port 的 mobile 适配器（ADR-0173 决策 2）—— 列表 + 活跃指针落 `expo-sqlite/kv-store`（ADR-0125）。
//
// 🔒 只存列表元数据（地址、进入方式、昵称、时间戳）：**不含凭据、不含金融数值**。
//
// 读走**同步**变体（`getItemSync`）：冷启首帧从这里恢复活跃账户身份（ADR-0141 决策 1 授权的那一处同步读）。
//
// 解码逐条校验：单条脏数据只丢那一条，整体不合契约回 `undefined`（= 没有列表）。底座抛错由注册表兜住。
//
// schema v2：账户来源只认二元（ADR-0182 决策 1 / 5，SIGLA-2077 修订）——已删来源（社交 / 外部钱包 / 关联桌面 / 观察地址）的条目解码时丢弃，
// 不做迁移、不留 v1 与旧「上次登录身份」键的读兼容（无存量用户）。条目上旧版的 `needsReauth` 字段读时忽略。
// 条目上的 `hidden`（隐藏账户，ADR-0182 决策 4）是 v2 内的增量字段：缺省读作可见，不升版本号。
import type { AccountSource, SavedAccount, SavedAccounts, SavedAccountStore } from "@sigla/account";
import { canHideSavedAccount } from "@sigla/account/shell";
import { isValidAddress, normalizeAddress } from "@sigla/shared-kernel";

import { kvStore } from "../storage/kvStore";

export const SAVED_ACCOUNTS_KEY = "sigla:saved-accounts";

const SCHEMA_VERSION = 2;

/** 本适配器需要的 KV 底座能力面（= `expo-sqlite/kv-store` 的同步子集），测试注入内存实现。 */
export interface SavedAccountBackend {
  readonly getItemSync: (key: string) => string | null;
  readonly setItemSync: (key: string, value: string) => void;
  readonly removeItemSync: (key: string) => void;
}

// 方法挂在 `SQLiteStorage` 原型上，解构取用会丢 `this`，故逐个转调。
const kvStoreBackend: SavedAccountBackend = {
  getItemSync: (key) => kvStore.getItemSync(key),
  setItemSync: (key, value) => kvStore.setItemSync(key, value),
  removeItemSync: (key) => void kvStore.removeItemSync(key),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

// 账户来源二元；其余 kind（含已删的 social / external / linkedDesktop / 观察地址）⇒ 丢弃该条。
function decodeSource(raw: unknown): AccountSource | undefined {
  if (!isRecord(raw)) return undefined;
  switch (raw.kind) {
    case "localSeed":
      return isValidAddress(raw.vaultId) && isIndex(raw.index)
        ? { kind: "localSeed", vaultId: normalizeAddress(raw.vaultId), index: raw.index }
        : undefined;
    case "importedKey":
      return isValidAddress(raw.vaultId)
        ? { kind: "importedKey", vaultId: normalizeAddress(raw.vaultId) }
        : undefined;
    default:
      return undefined;
  }
}

function decodeAccount(raw: unknown): SavedAccount | undefined {
  if (!isRecord(raw)) return undefined;
  const source = decodeSource(raw.source);
  const nickname = optionalString(raw.nickname);
  if (
    !isValidAddress(raw.address) ||
    source === undefined ||
    nickname === null ||
    !isTimestamp(raw.addedAt) ||
    !isTimestamp(raw.lastUsedAt) ||
    (raw.hidden !== undefined && typeof raw.hidden !== "boolean")
  ) {
    return undefined;
  }
  return {
    address: normalizeAddress(raw.address),
    source,
    nickname,
    addedAt: raw.addedAt,
    lastUsedAt: raw.lastUsedAt,
    // 缺省 = 可见；只有助记词派生账户可隐藏，别的来源带着 `hidden: true` 也按可见读（ADR-0182 决策 4）。
    hidden: raw.hidden === true && canHideSavedAccount({ source }),
  };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** 解码新格式；整体不合契约回 `undefined`。不变量（去重 / 上限 / 活跃指针）由注册表的 normalize 修。 */
export function decodeSavedAccounts(raw: string): SavedAccounts | undefined {
  const decoded = parseJson(raw);
  if (!isRecord(decoded) || decoded.v !== SCHEMA_VERSION || !Array.isArray(decoded.accounts)) {
    return undefined;
  }
  const accounts = decoded.accounts.flatMap((entry: unknown) => {
    const account = decodeAccount(entry);
    return account === undefined ? [] : [account];
  });
  const activeAddress = isValidAddress(decoded.activeAddress)
    ? normalizeAddress(decoded.activeAddress)
    : undefined;
  return { accounts, activeAddress };
}

export function encodeSavedAccounts(state: SavedAccounts): string {
  return JSON.stringify({
    v: SCHEMA_VERSION,
    accounts: state.accounts,
    activeAddress: state.activeAddress,
  });
}

export function createSavedAccountStorage(
  backend: SavedAccountBackend = kvStoreBackend,
): SavedAccountStore {
  function write(state: SavedAccounts): void {
    backend.setItemSync(SAVED_ACCOUNTS_KEY, encodeSavedAccounts(state));
  }

  return {
    load() {
      const raw = backend.getItemSync(SAVED_ACCOUNTS_KEY);
      return raw === null ? undefined : decodeSavedAccounts(raw);
    },
    save(state) {
      try {
        write(state);
      } catch (error) {
        // 写不进去就**宁可失忆也不复活**：删掉整条列表，下次冷启 = 未登录。否则登出时写失败，
        // 旧列表留在盘上，被移除的账户（身份即活跃账户、不靠回水确认）下次冷启就自己登回去了。
        try {
          backend.removeItemSync(SAVED_ACCOUNTS_KEY);
        } catch {
          // 两条路都不通只能放弃；把原错误交给注册表（它只损失下次冷启的恢复）。
        }
        throw error;
      }
    },
  };
}
