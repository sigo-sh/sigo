package pro.sigla.keyvault

import java.util.UUID

// 手抄备份会话（SIGLA-1483）：一次 user presence 换一段有限时长的「秘密展示 + 抽查校验」——秘密读出后只住在这里，
// 原生展示 / 校验 view 凭不透明会话 id 取「格」，JS 只拿 id 与格数。
// 两种秘密（SIGLA-1485）：助记词熵（一格一个词）· 一把确认档私钥（64 位十六进制切 16 格、每格 4 位）。
// 10 分钟过期、`end` 即清零；进程被杀即消失（不落盘）。与 iOS BackupSessionStore.swift 同形。
object BackupSessionStore {
  enum class Secret { ENTROPY, PRIVATE_KEY }

  private const val TTL_MS = 600_000L
  /** 私钥每格的十六进制位数：16 格 × 4 位，与助记词格同一套两列版式。 */
  const val PRIVATE_KEY_GROUP_SIZE = 4

  private class Entry(val kind: Secret, val secret: ByteArray, val expiresAt: Long)

  private val entries = HashMap<String, Entry>()

  @Synchronized
  fun begin(kind: Secret, secret: ByteArray): String {
    purgeExpired()
    val id = UUID.randomUUID().toString()
    entries[id] = Entry(kind, secret, System.currentTimeMillis() + TTL_MS)
    return id
  }

  /** 会话里的格（助记词词 / 私钥十六进制分组）。会话不存在 / 过期一律 `ERR_VAULT_INPUT_NOT_FOUND`（不区分）。 */
  @Synchronized
  fun words(id: String): List<String> {
    purgeExpired()
    val entry = entries[id] ?: throw VaultException(VaultErrorCode.INPUT_NOT_FOUND, "backup session not found", "BackupSession")
    return when (entry.kind) {
      Secret.ENTROPY -> pro.sigla.keyvault.core.mnemonicWords(entry.secret)
      Secret.PRIVATE_KEY -> entry.secret.joinToString("") { "%02x".format(it) }.chunked(PRIVATE_KEY_GROUP_SIZE)
    }
  }

  /** 私钥会话的整串 `0x` + 小写十六进制（导出页单块展示与复制，ADR-0213）。助记词会话一律拒——复制助记词在结构上做不到。 */
  @Synchronized
  fun privateKeyHex(id: String): String {
    purgeExpired()
    val entry = entries[id] ?: throw VaultException(VaultErrorCode.INPUT_NOT_FOUND, "backup session not found", "BackupSession")
    if (entry.kind != Secret.PRIVATE_KEY) {
      throw VaultException(VaultErrorCode.POLICY_REJECTED, "only private key sessions can be shown as hex", "SessionKind")
    }
    return "0x" + entry.secret.joinToString("") { "%02x".format(it) }
  }

  /** 格数（JS 据此算 view 高度与抽查位置）。 */
  fun cellCount(kind: Secret, secretLength: Int): Int = when (kind) {
    Secret.ENTROPY -> secretLength * 3 / 4
    Secret.PRIVATE_KEY -> secretLength * 2 / PRIVATE_KEY_GROUP_SIZE
  }

  @Synchronized
  fun end(id: String) {
    entries.remove(id)?.secret?.fill(0)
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
