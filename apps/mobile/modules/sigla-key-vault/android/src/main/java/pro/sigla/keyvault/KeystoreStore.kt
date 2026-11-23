package pro.sigla.keyvault

import android.content.Context
import android.security.keystore.KeyInfo
import android.util.Log
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.io.File
import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

// 金库条目的形态。文件名 = `<kind>_<id 小写>.bin`，id 对 seed 是 vaultId（= index-0 地址），对 key 是该 key 的地址，
// 对两个备份条目恒为 `current`。
enum class VaultEntryKind(val wire: String) {
  /** 助记词熵。确认档（读要 user presence）。 */
  SEED("seed"),
  /** 确认档 key blob（派生地址 / 导入私钥）。 */
  MASTER("master"),
  /** 静默档 key blob。不弹认证。 */
  SILENT("silent"),
  /**
   * 本机这套云备份密钥（ADR-0183）= 钉住的加密公钥 ‖ 签名公钥（各 32 B）‖ 签名私钥 blob，一条存、一次替换（不会半新半旧）。
   * 不弹认证——签名私钥解不开任何备份；放金库是为了 JS 写不到。
   */
  BACKUP_KEYS("backupKeys");

  val requiresUserPresence get() = this == SEED || this == MASTER

  companion object {
    fun fromWire(value: String) = entries.firstOrNull { it.wire == value }
  }
}

// Android Keystore 包裹 + 应用私有文件落盘（ADR-0177 存储决议）：
// - 静默档：Keystore AES-256-GCM wrapping key，`setUnlockedDeviceRequired`，不要求认证。
// - 确认档：Keystore RSA-2048 OAEP 混合加密——每条随机 AES-256-GCM DEK 加密明文，DEK 由 RSA 公钥包裹。
//   私钥 `setUserAuthenticationParameters(0, BIOMETRIC_STRONG | DEVICE_CREDENTIAL)`（每次解包都要一次认证、无时间窗）+
//   `setInvalidatedByBiometricEnrollment(false)`（换指纹 / 人脸不毁 key，设备凭据兜底）+ `setUnlockedDeviceRequired`。
//   选混合加密而非对称 AES：认证绑定的对称 key 连**加密**都要认证，一次建钱包（seed + index-0 key）要弹两次；
//   公钥加密不受认证约束 ⇒ 写入零弹窗、读取每次一弹，与 iOS `.userPresence` 的语义逐条对齐。
// - 两把 Keystore key 都先试 StrongBox，`StrongBoxUnavailableException` 回退 TEE。
// - 落 `noBackupFilesDir`：系统备份与设备迁移天然不带走；manifest 另由 config plugin 关 allowBackup + dataExtractionRules。
// - 关锁屏语义与 iOS `WhenPasscodeSetThisDeviceOnly` 对齐：iOS 关密码即系统删条目；Android 只作废认证绑定的 key、
//   密文文件还在（僵尸条目）。故每次访问前 `enforcePasscodeInvariant()`：设备已无锁屏，或确认档包裹 key 已被永久作废
//   （关过锁屏再设回）⇒ 整库清空（两把 Keystore key + 全部密文），之后的清单 / 读取与 iOS 一样「条目不存在」。
class KeystoreStore(context: Context, private val device: DeviceSecurity) {
  private val dir = File(context.noBackupFilesDir, "sigla-key-vault").apply { mkdirs() }
  private val random = SecureRandom()
  private val keyStore = KeyStore.getInstance(DeviceSecurity.KEYSTORE).apply { load(null) }

  /** 写入新条目；已存在返回 false 且不覆盖。 */
  @Synchronized
  fun insert(kind: VaultEntryKind, id: String, plaintext: ByteArray): Boolean {
    enforcePasscodeInvariant()
    val file = fileOf(kind, id)
    if (file.exists()) return false
    val sealed = if (kind.requiresUserPresence) sealMaster(plaintext) else sealSilent(plaintext)
    // 先写临时文件再原子改名：进程中途被杀不会留下半截密文
    val tmp = File(dir, "${file.name}.tmp")
    tmp.writeBytes(sealed)
    if (!tmp.renameTo(file)) {
      tmp.delete()
      throw VaultException(VaultErrorCode.STORAGE, "cannot persist vault entry", "Rename")
    }
    return true
  }

  fun contains(kind: VaultEntryKind, id: String): Boolean {
    enforcePasscodeInvariant()
    return fileOf(kind, id).exists()
  }

  /** 静默档直接解；确认档返回一个待认证的解包器（认证由 BiometricGate 驱动）。 */
  fun readSilent(id: String): ByteArray = readUnprotected(VaultEntryKind.SILENT, id)

  /** 不要认证的条目（静默档 key、备份密钥）直接解。 */
  fun readUnprotected(kind: VaultEntryKind, id: String): ByteArray {
    require(!kind.requiresUserPresence) { "confirmed-tier entries need authentication" }
    enforcePasscodeInvariant()
    val bytes = readFile(kind, id)
    val buffer = ByteBuffer.wrap(bytes)
    require(buffer.get() == FORMAT_SILENT) { "bad silent entry format" }
    val iv = ByteArray(IV_BYTES).also { buffer.get(it) }
    val cipher = Cipher.getInstance(AES_GCM)
    cipher.init(Cipher.DECRYPT_MODE, silentKey(), GCMParameterSpec(TAG_BITS, iv))
    return cipher.doFinal(bytes, buffer.position(), buffer.remaining())
  }

  /** 读确认档条目第一步：拿到已用私钥 init 的 RSA cipher，交给 BiometricPrompt 的 CryptoObject 认证。 */
  fun prepareMasterUnwrap(kind: VaultEntryKind, id: String): MasterUnwrap {
    enforcePasscodeInvariant()
    val bytes = readFile(kind, id)
    val buffer = ByteBuffer.wrap(bytes)
    require(buffer.get() == FORMAT_MASTER) { "bad master entry format" }
    val wrapped = ByteArray(buffer.short.toInt()).also { buffer.get(it) }
    val iv = ByteArray(IV_BYTES).also { buffer.get(it) }
    val ciphertext = ByteArray(buffer.remaining()).also { buffer.get(it) }
    val privateKey = keyStore.getKey(MASTER_ALIAS, null) as? PrivateKey
      ?: throw VaultException(VaultErrorCode.KEY_INVALIDATED, "master wrapping key is gone")
    val rsa = Cipher.getInstance(RSA_OAEP).apply { init(Cipher.DECRYPT_MODE, privateKey, OAEP_SPEC) }
    return MasterUnwrap(rsa, wrapped, iv, ciphertext)
  }

  class MasterUnwrap(val cipher: Cipher, private val wrapped: ByteArray, private val iv: ByteArray, private val ciphertext: ByteArray) {
    /** 认证通过后调用：`authenticated` 是 BiometricPrompt 回传的同一个 cipher。 */
    fun open(authenticated: Cipher): ByteArray {
      val dek = authenticated.doFinal(wrapped)
      try {
        val aes = Cipher.getInstance(AES_GCM)
        aes.init(Cipher.DECRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(TAG_BITS, iv))
        return aes.doFinal(ciphertext)
      } finally {
        dek.fill(0)
      }
    }
  }

  /** 覆盖写（不要认证的条目）：先删后写。只给备份密钥与钉住的公钥用——它们随开关重开 / 恢复整体替换。 */
  @Synchronized
  fun replace(kind: VaultEntryKind, id: String, plaintext: ByteArray) {
    if (kind.requiresUserPresence) {
      throw VaultException(VaultErrorCode.INVALID_REQUEST, "confirmed-tier entries are insert-only", "Replace")
    }
    delete(kind, id)
    insert(kind, id, plaintext)
  }

  @Synchronized
  fun delete(kind: VaultEntryKind, id: String) {
    val file = fileOf(kind, id)
    if (file.exists() && !file.delete()) {
      throw VaultException(VaultErrorCode.STORAGE, "cannot delete vault entry", "Delete")
    }
  }

  fun list(): List<Pair<VaultEntryKind, String>> {
    enforcePasscodeInvariant()
    return (dir.listFiles() ?: emptyArray()).mapNotNull { file ->
      val name = file.name.removeSuffix(".bin").takeIf { file.name.endsWith(".bin") } ?: return@mapNotNull null
      val parts = name.split('_', limit = 2)
      val kind = parts.getOrNull(0)?.let(VaultEntryKind::fromWire) ?: return@mapNotNull null
      kind to (parts.getOrNull(1) ?: return@mapNotNull null)
    }
  }

  /** 见类注释：锁屏被移除过 ⇒ 整库作废。只读属性与 cipher.init，不需要认证、不弹窗。 */
  @Synchronized
  fun enforcePasscodeInvariant() {
    if (!device.passcodeSet() || masterKeyInvalidated()) purgeAll()
  }

  private fun masterKeyInvalidated(): Boolean {
    val privateKey = keyStore.getKey(MASTER_ALIAS, null) as? PrivateKey
      ?: return dir.listFiles()?.any { it.name.startsWith("${VaultEntryKind.MASTER.wire}_") || it.name.startsWith("${VaultEntryKind.SEED.wire}_") } == true
    return try {
      Cipher.getInstance(RSA_OAEP).init(Cipher.DECRYPT_MODE, privateKey, OAEP_SPEC)
      false
    } catch (_: KeyPermanentlyInvalidatedException) {
      true
    }
  }

  /** 真实包裹 key 的硬件级别；还没生成过金库 key 时返回 null（由探针代用）。取两把里较弱的那一档。 */
  fun wrappingKeyLevel(): String? {
    val levels = listOfNotNull(
      (keyStore.getKey(MASTER_ALIAS, null) as? PrivateKey)?.let { key ->
        KeyFactory.getInstance(key.algorithm, DeviceSecurity.KEYSTORE).getKeySpec(key, KeyInfo::class.java)
      },
      (keyStore.getKey(SILENT_ALIAS, null) as? SecretKey)?.let { key ->
        SecretKeyFactory.getInstance(key.algorithm, DeviceSecurity.KEYSTORE).getKeySpec(key, KeyInfo::class.java) as KeyInfo
      },
    ).map { DeviceSecurity.levelOf(it) }
    return listOf(DeviceSecurity.LEVEL_SOFTWARE, DeviceSecurity.LEVEL_TEE, DeviceSecurity.LEVEL_STRONGBOX)
      .firstOrNull { it in levels }
  }

  private fun purgeAll() {
    val files = dir.listFiles().orEmpty()
    if (files.isEmpty() && !keyStore.containsAlias(MASTER_ALIAS) && !keyStore.containsAlias(SILENT_ALIAS)) return
    Log.w(TAG, "lock screen removed or wrapping key invalidated: purging ${files.size} vault entries")
    files.forEach { it.delete() }
    keyStore.deleteEntry(MASTER_ALIAS)
    keyStore.deleteEntry(SILENT_ALIAS)
  }

  // ───────── 封装 ─────────

  private fun sealSilent(plaintext: ByteArray): ByteArray {
    val cipher = Cipher.getInstance(AES_GCM).apply { init(Cipher.ENCRYPT_MODE, silentKey()) }
    val ciphertext = cipher.doFinal(plaintext)
    return ByteBuffer.allocate(1 + IV_BYTES + ciphertext.size)
      .put(FORMAT_SILENT).put(cipher.iv).put(ciphertext).array()
  }

  private fun sealMaster(plaintext: ByteArray): ByteArray {
    val dek = ByteArray(32).also(random::nextBytes)
    try {
      val iv = ByteArray(IV_BYTES).also(random::nextBytes)
      val aes = Cipher.getInstance(AES_GCM)
      aes.init(Cipher.ENCRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(TAG_BITS, iv))
      val ciphertext = aes.doFinal(plaintext)
      // 公钥加密走软件 provider（Keystore 只托管私钥一侧）；参数与解包侧 OAEP_SPEC 逐项一致
      val rsa = Cipher.getInstance(RSA_OAEP).apply { init(Cipher.ENCRYPT_MODE, masterPublicKey(), OAEP_SPEC) }
      val wrapped = rsa.doFinal(dek)
      return ByteBuffer.allocate(1 + 2 + wrapped.size + IV_BYTES + ciphertext.size)
        .put(FORMAT_MASTER).putShort(wrapped.size.toShort()).put(wrapped).put(iv).put(ciphertext).array()
    } finally {
      dek.fill(0)
    }
  }

  // ───────── Keystore key ─────────

  @Synchronized
  private fun silentKey(): SecretKey {
    (keyStore.getKey(SILENT_ALIAS, null) as? SecretKey)?.let { return it }
    return withStrongBoxFallback { strongBox ->
      val spec = KeyGenParameterSpec.Builder(SILENT_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setUnlockedDeviceRequired(true)
        .setIsStrongBoxBacked(strongBox)
        .build()
      KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, DeviceSecurity.KEYSTORE).run {
        init(spec)
        generateKey()
      }
    }
  }

  @Synchronized
  private fun masterPublicKey(): PublicKey {
    val existing = keyStore.getCertificate(MASTER_ALIAS)?.publicKey
    val publicKey = existing ?: withStrongBoxFallback { strongBox ->
      val spec = KeyGenParameterSpec.Builder(MASTER_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(2048)
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
        .setUserAuthenticationRequired(true)
        .setUserAuthenticationParameters(
          0,
          KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
        )
        .setInvalidatedByBiometricEnrollment(false)
        .setUnlockedDeviceRequired(true)
        .setIsStrongBoxBacked(strongBox)
        .build()
      KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, DeviceSecurity.KEYSTORE).run {
        initialize(spec)
        generateKeyPair().public
      }
    }
    // 拷成软件 provider 的公钥对象：AndroidKeyStore provider 的公钥 cipher 会按私钥的认证约束拒绝加密
    return KeyFactory.getInstance(publicKey.algorithm).generatePublic(X509EncodedKeySpec(publicKey.encoded))
  }

  private fun <T> withStrongBoxFallback(generate: (strongBox: Boolean) -> T): T {
    if (device.strongBoxAvailable()) {
      try {
        return generate(true)
      } catch (_: StrongBoxUnavailableException) {
        // 回退 TEE
      }
    }
    return generate(false)
  }

  private fun fileOf(kind: VaultEntryKind, id: String): File {
    val normalized = id.lowercase()
    val pattern = if (kind.requiresUserPresence || kind == VaultEntryKind.SILENT) ID_PATTERN else BACKUP_ID_PATTERN
    if (!normalized.matches(pattern)) throw VaultException(VaultErrorCode.INVALID_REQUEST, "invalid vault id", "VaultId")
    return File(dir, "${kind.wire}_$normalized.bin")
  }

  private fun readFile(kind: VaultEntryKind, id: String): ByteArray {
    val file = fileOf(kind, id)
    if (!file.exists()) throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "vault entry not found")
    return file.readBytes()
  }

  companion object {
    private const val TAG = "SiglaKeyVault"
    private const val SILENT_ALIAS = "sigla.vault.silent.v1"
    private const val MASTER_ALIAS = "sigla.vault.master.v1"
    private const val AES_GCM = "AES/GCM/NoPadding"
    private const val RSA_OAEP = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
    // Keystore 的 OAEP 只支持 MGF1-SHA1（setMgf1Digests 要 API 34）；主摘要 SHA-256
    private val OAEP_SPEC = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
    private const val FORMAT_SILENT: Byte = 1
    private const val FORMAT_MASTER: Byte = 2
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private val ID_PATTERN = Regex("^0x[0-9a-f]{40}$")
    private val BACKUP_ID_PATTERN = Regex("^current$")
  }
}
