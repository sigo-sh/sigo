import type { UserSessionRecord, UserSessionStore, UserSessionTarget } from "@sigla/users";
import { normalizeUserWalletAddress } from "@sigla/users/shell";

/**
 * 用户会话的本机安全存储适配（SIGLA-1631）。
 *
 * 🔒 分界：token **只**进 iOS Keychain（`expo-secure-store`），永不进 `expo-sqlite/kv-store`
 * （普通 KV）、queryKey、日志或错误上报。key 里只有「环境 + 地址」，值里才含 token。
 * 值里只有 refresh token + 非 secret 元数据（ADR-0249）；短期 access token 只在会话 controller 内存，从不落盘。
 *
 * 🔒 并发语义（接口契约，不是实现细节）：同一 key 的 read / write / removeIfTokenMatches 串行；
 * `removeIfTokenMatches` 只删**读到的这条 refresh token**，所以旧 401 / 旧登录清理晚到、A→B→A、
 * 移除与在途写入并发时，都不会删掉后来保存的新 token。
 *
 * 🔒 旧「网络 × 地址」会话键（SIGLA-1654，已不再读取）是同一台设备上的凭据：`removeIfTokenMatches`
 * / `removeAllForWallet` 会在同一个本机清理边界里一并删除，失败向上抛（显式退出 = `local-failed`），
 * 不让「本机已退出」的界面掩盖没删干净的旧 token。`read` 永不触碰旧键（普通恢复不迁移、不扫描）。
 *
 * key 形态：`sigla.user.session.v1.<origin-slug>-<origin-hash>.<address>`。
 * SecureStore 只允许 `[A-Za-z0-9._-]`，故 origin 做 slug + FNV-1a 短哈希（清钱包时按已知
 * origin 重新算 key，不需要反解）。读回还要核对值里的 `apiOrigin` / `walletAddress`。
 */

/** v2 = refresh token 记录（ADR-0249）；v1（单一 30 天 access token）读回即按畸形删除，需重新登录。 */
const STORAGE_VERSION = 2;
const KEY_PREFIX = "sigla.user.session.v1";

/** 安全存储的最小读写面（测试注入内存实现；生产是 expo-secure-store）。 */
export interface UserSessionSecureStorageDriver {
  readItem(key: string): Promise<string | null>;
  writeItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/**
 * 旧 SIGLA-1654「网络 × 地址」会话键的删除口。
 *
 * 旧键已不再被读取（token 不绑定 API origin，无法安全迁移），但仍是本机凭据：明确结束本机身份时
 * 必须和 canonical 记录一起删除。删除失败要向上抛——调用方据此保持「还没退出」并允许重试。
 */
export interface UserSessionLegacyCleanup {
  deleteForWallet(walletAddress: string): Promise<void>;
}

export function userSessionStorageKey(target: UserSessionTarget): string {
  return `${KEY_PREFIX}.${originSlug(target.apiOrigin)}.${normalizeUserWalletAddress(target.walletAddress)}`;
}

export function createSecureUserSessionStore(
  driver: UserSessionSecureStorageDriver,
  knownApiOrigins: readonly string[],
  legacyCleanup?: UserSessionLegacyCleanup,
): UserSessionStore {
  /** 同 key 的串行尾指针；只保留最后一个 promise，结束后清掉。 */
  const tails = new Map<string, Promise<unknown>>();

  function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  }

  return {
    read(target) {
      const key = userSessionStorageKey(target);
      return serialize(key, async () => {
        const raw = await driver.readItem(key);
        if (raw === null) return null;
        const record = parseRecord(raw, target);
        if (record === null) {
          // 畸形 / 环境或地址错配：在同一个串行临界区里删掉，后来的 write 不可能被误删。
          await driver.deleteItem(key).catch(() => undefined);
          return null;
        }
        return record;
      });
    },

    write(target, session) {
      const key = userSessionStorageKey(target);
      return serialize(key, () => driver.writeItem(key, serializeRecord(session)));
    },

    removeIfTokenMatches(target, refreshToken) {
      const key = userSessionStorageKey(target);
      return serialize(key, async () => {
        const raw = await driver.readItem(key);
        let removed = false;
        if (raw !== null) {
          const record = parseRecord(raw, target);
          if (record !== null && record.refreshToken === refreshToken) {
            await driver.deleteItem(key);
            removed = true;
          }
        }
        // 旧「网络 × 地址」键不再被读取，但仍是本机凭据：明确结束本机身份时必须一起删。
        // 与 canonical 是否命中无关——重试时 canonical 可能已删掉，旧键仍需再清一次。
        await legacyCleanup?.deleteForWallet(target.walletAddress);
        return removed;
      });
    },

    async removeAllForWallet(walletAddress) {
      const address = normalizeUserWalletAddress(walletAddress);
      const records: UserSessionRecord[] = [];
      const failures: unknown[] = [];
      for (const apiOrigin of knownApiOrigins) {
        const target: UserSessionTarget = { apiOrigin, walletAddress: address };
        const key = userSessionStorageKey(target);
        try {
          await serialize(key, async () => {
            const raw = await driver.readItem(key);
            const record = raw === null ? null : parseRecord(raw, target);
            if (record !== null) records.push(record);
            await driver.deleteItem(key);
          });
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        await legacyCleanup?.deleteForWallet(address);
      } catch (error) {
        failures.push(error);
      }
      if (failures.length > 0)
        throw new AggregateError(failures, "Failed to clear user sessions from secure storage");
      return records;
    },
  };
}

function serializeRecord(session: UserSessionRecord): string {
  return JSON.stringify({
    v: STORAGE_VERSION,
    apiOrigin: session.apiOrigin,
    refreshToken: session.refreshToken,
    sessionExpiresAt: session.sessionExpiresAt,
    userId: session.userId,
    walletAddress: normalizeUserWalletAddress(session.walletAddress),
  });
}

function parseRecord(raw: string, target: UserSessionTarget): UserSessionRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  if (
    body["v"] !== STORAGE_VERSION ||
    typeof body["apiOrigin"] !== "string" ||
    typeof body["refreshToken"] !== "string" ||
    typeof body["sessionExpiresAt"] !== "string" ||
    typeof body["userId"] !== "string" ||
    typeof body["walletAddress"] !== "string"
  )
    return null;
  if (body["apiOrigin"] !== target.apiOrigin) return null;
  if (normalizeUserWalletAddress(body["walletAddress"]) !== target.walletAddress) return null;
  return {
    apiOrigin: body["apiOrigin"],
    refreshToken: body["refreshToken"],
    sessionExpiresAt: body["sessionExpiresAt"],
    userId: body["userId"],
    walletAddress: normalizeUserWalletAddress(body["walletAddress"]),
  };
}

/** origin → SecureStore 合法 key 片段（slug + 64 位 FNV-1a 短哈希）。 */
function originSlug(apiOrigin: string): string {
  const slug = apiOrigin.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `${slug}-${fnv1a(apiOrigin)}`;
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
