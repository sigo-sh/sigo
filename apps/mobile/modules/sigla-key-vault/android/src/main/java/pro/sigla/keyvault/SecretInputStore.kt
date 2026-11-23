package pro.sigla.keyvault

import java.util.UUID

// 原生秘密输入暂存：助记词 / 私钥由原生输入 view（`SecretInputView`，SIGLA-1485）收进这里，JS 只拿一个不透明句柄去调 importMnemonic / importPrivateKey。
// 句柄单次有效（取即删）、5 分钟过期；秘密以 ByteArray 存，取走后由调用方清零、过期即清零。与 iOS SecretInputStore.swift 同形。
object SecretInputStore {
  enum class Kind(val wire: String) {
    MNEMONIC("mnemonic"),
    PRIVATE_KEY("privateKey"),
    /** 云备份密码（SIGLA-1486，`PasswordInputView`）：借用语义（ADR-0181）——封装 / 校验 / 打开都不消耗它，持有者用 [discard] 释放，否则 5 分钟过期。从不过桥。 */
    BACKUP_PASSWORD("backupPassword");

    companion object {
      fun fromWire(value: String) = entries.firstOrNull { it.wire == value }
    }
  }

  private const val TTL_MS = 300_000L

  private class Entry(val kind: Kind, val secret: ByteArray, val expiresAt: Long)

  private val entries = HashMap<String, Entry>()

  @Synchronized
  fun stage(kind: Kind, secret: ByteArray): String {
    purgeExpired()
    val handle = UUID.randomUUID().toString()
    entries[handle] = Entry(kind, secret, System.currentTimeMillis() + TTL_MS)
    return handle
  }

  /** 取走并删除。句柄不存在 / 过期 / 种类不符一律 `ERR_VAULT_INPUT_NOT_FOUND`（不区分，免得句柄被枚举）。 */
  @Synchronized
  fun take(handle: String, kind: Kind): ByteArray {
    purgeExpired()
    val entry = entries.remove(handle) ?: throw VaultException(VaultErrorCode.INPUT_NOT_FOUND, "secret input handle not found")
    if (entry.kind != kind) {
      entry.secret.fill(0)
      throw VaultException(VaultErrorCode.INPUT_NOT_FOUND, "secret input handle not found")
    }
    return entry.secret
  }

  /** 借用：返回一份拷贝、句柄仍留在暂存里（调用方清零自己那份拷贝）。不存在 / 过期 / 种类不符一律 `ERR_VAULT_INPUT_NOT_FOUND`。 */
  @Synchronized
  fun borrow(handle: String, kind: Kind): ByteArray {
    purgeExpired()
    val entry = entries[handle]
    if (entry == null || entry.kind != kind) throw VaultException(VaultErrorCode.INPUT_NOT_FOUND, "secret input handle not found")
    return entry.secret.copyOf()
  }

  /** 释放句柄并清零。不存在不算错。 */
  @Synchronized
  fun discard(handle: String) {
    entries.remove(handle)?.secret?.fill(0)
  }

  private fun purgeExpired() {
    val now = System.currentTimeMillis()
    val iterator = entries.entries.iterator()
    while (iterator.hasNext()) {
      val entry = iterator.next().value
      if (entry.expiresAt < now) {
        entry.secret.fill(0)
        iterator.remove()
      }
    }
  }
}
