// 密钥金库的失败契约（`KeyVault` port 的一部分）：码表与 apps/mobile/modules/sigla-key-vault 的
// ios/VaultError.swift、android/.../VaultException.kt 逐字一致。原生抛出物 → 本类的解析器住壳内适配器
// （`toKeyVaultError`），fake 金库直接抛本类——account 等下游据 `code` 分支，不认原生细节。
export const KEY_VAULT_ERROR_CODES = [
  /** 设备未设锁屏密码：拒绝创建 / 导入（设备安全门）。 */
  "ERR_VAULT_DEVICE_NOT_SECURE",
  /** 无硬件级密钥保护且当前构建拒建（`softwareRefused`）：拒绝创建 / 导入。 */
  "ERR_VAULT_SECURITY_LEVEL_REFUSED",
  /** 系统版本不支持（Android < 11）或 debug-only 能力在 release 包被调用。 */
  "ERR_VAULT_DEVICE_UNSUPPORTED",
  "ERR_VAULT_USER_CANCELED",
  /** 认证失败 / 锁定 / 当前不允许弹认证。 */
  "ERR_VAULT_AUTH_FAILED",
  "ERR_VAULT_KEY_NOT_FOUND",
  /** 包裹 key 已被系统作废（如关掉锁屏后 Android Keystore 的认证绑定 key 失效）。 */
  "ERR_VAULT_KEY_INVALIDATED",
  /** 原生秘密输入句柄不存在 / 已用过 / 过期。 */
  "ERR_VAULT_INPUT_NOT_FOUND",
  "ERR_VAULT_INVALID_MNEMONIC",
  "ERR_VAULT_INVALID_PRIVATE_KEY",
  "ERR_VAULT_INVALID_REQUEST",
  /** 签名策略表外（detail = 拒签原因名）。 */
  "ERR_VAULT_POLICY_REJECTED",
  "ERR_VAULT_SIGNING_FAILED",
  /** 云备份密码不满足策略（≥ 9 字符 + zxcvbn ≥ 3，判官在原生 Rust 核心）。 */
  "ERR_VAULT_WEAK_PASSWORD",
  /** 云备份打不开：密码错误与文件被篡改同一个码、同一句文案（不给暴力破解者 oracle）。 */
  "ERR_VAULT_DECRYPTION_FAILED",
  /** 云备份文件不是本版本认得的格式（更新版本 App 封的 / 损坏）。 */
  "ERR_VAULT_BACKUP_UNSUPPORTED",
  "ERR_VAULT_BACKUP_NOT_FOUND",
  /** 云备份落点不可用（detail：`NoAccount` / `Unsupported` / `AuthRequired` / `Authorization`）。 */
  "ERR_VAULT_CLOUD_UNAVAILABLE",
  /** 云端读写失败（离线 / 超时 / HTTP 错误）。 */
  "ERR_VAULT_CLOUD_IO",
  "ERR_VAULT_STORAGE",
  "ERR_VAULT_INTERNAL",
] as const;

export type KeyVaultErrorCode = (typeof KEY_VAULT_ERROR_CODES)[number] | "ERR_VAULT_UNKNOWN";

export class KeyVaultError extends Error {
  readonly code: KeyVaultErrorCode;
  readonly detail: string | undefined;

  constructor(code: KeyVaultErrorCode, message: string, detail?: string) {
    super(message);
    this.name = "KeyVaultError";
    this.code = code;
    this.detail = detail;
  }
}
