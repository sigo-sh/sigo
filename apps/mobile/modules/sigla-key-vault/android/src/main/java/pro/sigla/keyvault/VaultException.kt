package pro.sigla.keyvault

import expo.modules.kotlin.exception.CodedException
import pro.sigla.keyvault.core.KeyVaultException
import pro.sigla.keyvault.core.MnemonicIssue

// 错误映射：Rust `KeyVaultException` / Keystore / BiometricPrompt → 稳定错误码（JS 侧 `KeyVaultErrorCode` 同表）。
// 码表与 iOS VaultError.swift 逐字一致；`detail` 以 `[detail] ` 前缀写进 message，JS 门面解析。
enum class VaultErrorCode(val code: String) {
  DEVICE_NOT_SECURE("ERR_VAULT_DEVICE_NOT_SECURE"),
  SECURITY_LEVEL_REFUSED("ERR_VAULT_SECURITY_LEVEL_REFUSED"),
  DEVICE_UNSUPPORTED("ERR_VAULT_DEVICE_UNSUPPORTED"),
  USER_CANCELED("ERR_VAULT_USER_CANCELED"),
  AUTH_FAILED("ERR_VAULT_AUTH_FAILED"),
  KEY_NOT_FOUND("ERR_VAULT_KEY_NOT_FOUND"),
  KEY_INVALIDATED("ERR_VAULT_KEY_INVALIDATED"),
  INPUT_NOT_FOUND("ERR_VAULT_INPUT_NOT_FOUND"),
  INVALID_MNEMONIC("ERR_VAULT_INVALID_MNEMONIC"),
  INVALID_PRIVATE_KEY("ERR_VAULT_INVALID_PRIVATE_KEY"),
  INVALID_REQUEST("ERR_VAULT_INVALID_REQUEST"),
  POLICY_REJECTED("ERR_VAULT_POLICY_REJECTED"),
  SIGNING_FAILED("ERR_VAULT_SIGNING_FAILED"),
  WEAK_PASSWORD("ERR_VAULT_WEAK_PASSWORD"),
  DECRYPTION_FAILED("ERR_VAULT_DECRYPTION_FAILED"),
  BACKUP_UNSUPPORTED("ERR_VAULT_BACKUP_UNSUPPORTED"),
  BACKUP_NOT_FOUND("ERR_VAULT_BACKUP_NOT_FOUND"),
  CLOUD_UNAVAILABLE("ERR_VAULT_CLOUD_UNAVAILABLE"),
  CLOUD_IO("ERR_VAULT_CLOUD_IO"),
  STORAGE("ERR_VAULT_STORAGE"),
  INTERNAL("ERR_VAULT_INTERNAL"),
}

class VaultException(code: VaultErrorCode, message: String, val detail: String? = null, cause: Throwable? = null) :
  CodedException(code.code, if (detail == null) message else "[$detail] $message", cause) {

  companion object {
    /** Rust 核心错误 → 码表。 */
    fun fromCore(error: KeyVaultException): VaultException = when (error) {
      is KeyVaultException.InvalidMnemonic -> VaultException(
        VaultErrorCode.INVALID_MNEMONIC,
        "invalid mnemonic",
        when (val issue = error.issue) {
          is MnemonicIssue.BadWordCount -> "BadWordCount"
          is MnemonicIssue.UnknownWord -> "UnknownWord:${issue.index}"
          is MnemonicIssue.BadChecksum -> "BadChecksum"
        },
      )
      is KeyVaultException.InvalidPrivateKey -> VaultException(VaultErrorCode.INVALID_PRIVATE_KEY, "invalid private key")
      is KeyVaultException.PolicyRejected -> VaultException(
        VaultErrorCode.POLICY_REJECTED,
        "rejected by signing policy",
        // PolicyRejection 枚举名是 SCREAMING_CASE，转成与 iOS 一致的 PascalCase
        error.reason.name.split('_').joinToString("") { it.lowercase().replaceFirstChar(Char::uppercase) },
      )
      is KeyVaultException.InvalidTypedData ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "invalid typed data: ${error.msg}", "TypedData")
      is KeyVaultException.InvalidTransaction ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "invalid transaction: ${error.msg}", "Transaction")
      is KeyVaultException.UnsupportedWordCount ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "unsupported word count", "WordCount")
      is KeyVaultException.InvalidDerivationIndex ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "invalid derivation index", "DerivationIndex")
      is KeyVaultException.SigningFailed -> VaultException(VaultErrorCode.SIGNING_FAILED, "signing failed")
      is KeyVaultException.InvalidBatch ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "invalid signing batch: ${error.msg}", "Batch")
      is KeyVaultException.BatchExpired ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "prepared batch expired", "BatchExpired")
      is KeyVaultException.BatchConsumed ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "prepared batch already consumed", "BatchConsumed")
      is KeyVaultException.SignerMismatch ->
        VaultException(VaultErrorCode.INVALID_REQUEST, "key does not match the prepared signer", "SignerMismatch")
      // 落盘材料解不开 = 存储损坏，不是调用方的错
      is KeyVaultException.InvalidEntropy, is KeyVaultException.InvalidKeyBlob ->
        VaultException(VaultErrorCode.INTERNAL, "stored key material is corrupt")
      is KeyVaultException.ExportNotAllowed ->
        VaultException(VaultErrorCode.POLICY_REJECTED, "only confirmed-tier keys can be exported", "TierMismatch")
      is KeyVaultException.WeakPassword -> VaultException(VaultErrorCode.WEAK_PASSWORD, "backup password too weak")
      // 密码错误 / 文件被篡改同一句，不区分（Rust 侧已保证）
      is KeyVaultException.DecryptionFailed ->
        VaultException(VaultErrorCode.DECRYPTION_FAILED, "backup could not be decrypted")
      is KeyVaultException.UnsupportedEnvelope, is KeyVaultException.MalformedEnvelope ->
        VaultException(VaultErrorCode.BACKUP_UNSUPPORTED, "backup file is not readable by this app version")
      is KeyVaultException.InvalidBackupMetadata ->
        VaultException(VaultErrorCode.INTERNAL, "backup metadata is invalid", "BackupMetadata")
    }

    /** 任意异常 → 码表（已是 VaultException 原样透传）。 */
    fun wrap(error: Throwable): VaultException = when (error) {
      is VaultException -> error
      is KeyVaultException -> fromCore(error)
      is android.security.keystore.KeyPermanentlyInvalidatedException ->
        VaultException(VaultErrorCode.KEY_INVALIDATED, "keystore key permanently invalidated", cause = error)
      is java.security.GeneralSecurityException ->
        VaultException(VaultErrorCode.STORAGE, "keystore operation failed", error.javaClass.simpleName, error)
      is java.io.IOException ->
        VaultException(VaultErrorCode.STORAGE, "vault file operation failed", error.javaClass.simpleName, error)
      else -> VaultException(VaultErrorCode.INTERNAL, error.message ?: error.javaClass.simpleName, cause = error)
    }
  }
}
