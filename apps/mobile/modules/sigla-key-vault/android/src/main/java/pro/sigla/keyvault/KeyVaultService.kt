package pro.sigla.keyvault

import android.app.Activity
import android.content.Context
import android.content.res.Resources
import android.os.Build
import pro.sigla.keyvault.core.BackupEntryInfo
import pro.sigla.keyvault.core.BackupEntryKind
import pro.sigla.keyvault.core.BackupKind
import pro.sigla.keyvault.core.BackupPublicKeys
import pro.sigla.keyvault.core.BackupSecret
import pro.sigla.keyvault.core.BackupWalletMetadata
import pro.sigla.keyvault.core.BatchStep
import pro.sigla.keyvault.core.BotAuthorizationKind
import pro.sigla.keyvault.core.FlowEndpoint
import pro.sigla.keyvault.core.IntentKind
import pro.sigla.keyvault.core.KeyRole
import pro.sigla.keyvault.core.OpenedBackupEntry
import pro.sigla.keyvault.core.PreviewNote
import pro.sigla.keyvault.core.PreviewSummary
import pro.sigla.keyvault.core.RiskTier
import pro.sigla.keyvault.core.SigningPreview
import pro.sigla.keyvault.core.StepSignature
import pro.sigla.keyvault.core.VaultKeyMaterial

// 金库编排（Android）：Keystore 条目 × Rust 核心。与 iOS 的 KeyVaultService.swift 逐方法同形。
// 秘密材料（熵 / key blob / 私钥）只在本类方法栈里出现，返回 JS 的只有地址、签名与布尔。
data class WalletImport(
  val vaultId: String,
  val address: String,
  val alreadyExisted: Boolean,
  /** 开关开着、秘密是这次新落金库的：已当场封进待上传队列（ADR-0183 决策 3）。 */
  val backupQueued: Boolean = false,
)

/** 条目种类在 JS 侧的名字（与 iOS 同表）。 */
internal fun entryKindName(kind: BackupEntryKind) = when (kind) {
  BackupEntryKind.SEED -> "seed"
  BackupEntryKind.IMPORTED_KEY -> "importedKey"
  BackupEntryKind.WALLET_METADATA -> "walletMetadata"
}

/** 待上传队列里的一个云文件操作（上报 JS）：条目的 `vaultId`、种类、是不是删除。 */
data class QueuedCloudEntry(val vaultId: String, val kind: String, val removal: Boolean)

/** 云端清单（ADR-0183）：有没有密钥文件 + 各条目的明文头。 */
data class CloudListing(val provider: String, val hasKeyFile: Boolean, val entries: List<BackupEntryInfo>)

data class CloudRestoredAccount(val index: Int, val address: String, val name: String?, val hidden: Boolean)

/** 恢复出的一个本地钱包：落进金库的钱包 + 按元数据重新派生出的账户（含 index 0，带备份里的账户名与隐藏状态）。 */
data class CloudRestoredWallet(
  val wallet: WalletImport,
  val kind: BackupKind,
  val walletName: String?,
  val accounts: List<CloudRestoredAccount>,
)

data class CloudRestoreAll(val wallets: List<CloudRestoredWallet>, val rejectedEntries: Int)

class KeyVaultService(private val context: Context, private val activity: () -> Activity?) {
  private val device = DeviceSecurity(context)
  private val store = KeystoreStore(context, device)
  private val outbox = CloudBackupOutbox(context)

  /** 级别以真实包裹 key 为准（已生成时），探针只在尚无金库 key 时代用；均经构建豁免映射后再上报。 */
  fun deviceSecurity() = device.status().let { status ->
    store.wrappingKeyLevel()?.let { status.copy(securityLevel = device.reportedLevel(it)) } ?: status
  }

  // ───────── 创建 / 导入 / 派生 ─────────

  fun createMnemonicWallet(wordCount: Int): WalletImport {
    device.requireSecureDevice()
    if (wordCount !in 0..255) throw VaultException(VaultErrorCode.INVALID_REQUEST, "unsupported word count", "WordCount")
    val entropy = pro.sigla.keyvault.core.generateMnemonicEntropy(wordCount.toUByte())
    try {
      return persistSeed(entropy).withQueuedSeed(entropy)
    } finally {
      entropy.fill(0)
    }
  }

  fun importMnemonic(handle: String): WalletImport {
    device.requireSecureDevice()
    val phrase = SecretInputStore.take(handle, SecretInputStore.Kind.MNEMONIC)
    try {
      // UniFFI 的 String 入参无法在 JVM 侧清零；Rust 侧进门即包 Zeroizing
      val entropy = pro.sigla.keyvault.core.mnemonicEntropyFromPhrase(String(phrase, Charsets.UTF_8))
      try {
        return persistSeed(entropy).withQueuedSeed(entropy)
      } finally {
        entropy.fill(0)
      }
    } finally {
      phrase.fill(0)
    }
  }

  fun importPrivateKey(handle: String): WalletImport {
    device.requireSecureDevice()
    val input = SecretInputStore.take(handle, SecretInputStore.Kind.PRIVATE_KEY)
    try {
      val privateKey = decodePrivateKeyHex(input)
      try {
        val material = pro.sigla.keyvault.core.importMasterKey(privateKey)
        try {
          val inserted = store.insert(VaultEntryKind.MASTER, material.address, material.keyBlob)
          val queued = inserted && queueNewSecret(BackupSecret.ImportedKey(privateKey.copyOf()), material.address)
          return WalletImport(material.address, material.address, alreadyExisted = !inserted, backupQueued = queued)
        } finally {
          material.keyBlob.fill(0)
        }
      } finally {
        privateKey.fill(0)
      }
    } finally {
      input.fill(0)
    }
  }

  private fun WalletImport.withQueuedSeed(entropy: ByteArray): WalletImport =
    if (alreadyExisted) this else copy(backupQueued = queueNewSecret(BackupSecret.Seed(entropy.copyOf()), vaultId))

  /** 派生 `m/44'/60'/0'/0/{index}`：读 seed 要过 user presence；派生出的 key 单独落盘，日常签名不再碰 seed。 */
  suspend fun deriveAccount(vaultId: String, index: Int, reason: String): String {
    device.requireSecureDevice()
    if (index < 0) throw VaultException(VaultErrorCode.INVALID_REQUEST, "invalid derivation index", "DerivationIndex")
    if (!store.contains(VaultEntryKind.SEED, vaultId)) throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "vault seed not found")
    val entropy = readConfirmed(VaultEntryKind.SEED, vaultId, reason)
    try {
      val material = pro.sigla.keyvault.core.deriveMasterKey(entropy, index.toUInt())
      try {
        store.insert(VaultEntryKind.MASTER, material.address, material.keyBlob)
        return material.address
      } finally {
        material.keyBlob.fill(0)
      }
    } finally {
      entropy.fill(0)
    }
  }

  /**
   * 开一段手抄备份会话（SIGLA-1483）：读 seed 过一次 user presence，熵交给 `BackupSessionStore`，返回会话 id 与词数。
   * 展示与抽查校验都在原生 view 里凭 id 取词——助记词从不过桥。
   */
  suspend fun beginBackupSession(vaultId: String, reason: String): Pair<String, Int> {
    if (!store.contains(VaultEntryKind.SEED, vaultId)) throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "vault seed not found")
    val entropy = readConfirmed(VaultEntryKind.SEED, vaultId, reason)
    val wordCount = BackupSessionStore.cellCount(BackupSessionStore.Secret.ENTROPY, entropy.size)
    return BackupSessionStore.begin(BackupSessionStore.Secret.ENTROPY, entropy) to wordCount
  }

  /**
   * 私钥展示会话（SIGLA-1485）：读一把确认档 key 过一次 user presence，Rust 取出私钥交给 `BackupSessionStore`。
   * 导入私钥的手抄备份与单账户私钥导出共用；静默档 key 不可导出（Rust 侧同样拒）。
   */
  suspend fun beginKeyExportSession(address: String, reason: String): Pair<String, Int> {
    if (resolveKey(address) != VaultEntryKind.MASTER) {
      throw VaultException(VaultErrorCode.POLICY_REJECTED, "only confirmed-tier keys can be exported", "TierMismatch")
    }
    val blob = readConfirmed(VaultEntryKind.MASTER, address, reason)
    try {
      val privateKey = pro.sigla.keyvault.core.exportPrivateKey(blob)
      val wordCount = BackupSessionStore.cellCount(BackupSessionStore.Secret.PRIVATE_KEY, privateKey.size)
      return BackupSessionStore.begin(BackupSessionStore.Secret.PRIVATE_KEY, privateKey) to wordCount
    } finally {
      blob.fill(0)
    }
  }

  fun endBackupSession(sessionId: String) = BackupSessionStore.end(sessionId)

  fun createSilentKey(): String {
    device.requireSecureDevice()
    val material = pro.sigla.keyvault.core.generateSilentKey()
    try {
      store.insert(VaultEntryKind.SILENT, material.address, material.keyBlob)
      return material.address
    } finally {
      material.keyBlob.fill(0)
    }
  }

  // ───────── 签名 ─────────

  /**
   * 静默档单签（agent 代签交易 action）：不弹认证、无确认面。确认档 key 一律拒——确认档只走 `confirmAndSign`
   * （原生确认面 + 原子批签，SIGLA-1503），这里没有绕过确认面的路径。与 iOS 同形。
   */
  fun signTypedData(address: String, typedDataJson: String): String {
    if (resolveKey(address) != VaultEntryKind.SILENT) {
      throw VaultException(
        VaultErrorCode.POLICY_REJECTED,
        "confirmed-tier keys sign only through the native confirmation",
        "ConfirmationRequired",
      )
    }
    val blob = store.readSilent(address)
    try {
      return hex(pro.sigla.keyvault.core.signTypedData(blob, typedDataJson))
    } finally {
      blob.fill(0)
    }
  }

  // ───────── 确认档：原生确认面 + 原子批签（SIGLA-1503） ─────────

  /**
   * 整批过 Rust 策略（任一步拒 ⇒ 不亮确认面、直接抛 `PolicyRejected`）→ 原生整屏确认面渲染每步 Rust preview →
   * 用户确认 ⇒ 确认面上发起一次 BiometricPrompt（CryptoObject 绑这把 key 的解包 cipher）→ 解包 → Rust 签 prepare 定下的
   * 内容 → 整批交回；解包出的 key blob 签完即清零，不跨调用持有。取消 ⇒ `ERR_VAULT_USER_CANCELED`；
   * 确认面呈现不了 ⇒ 抛错（失败关闭，无回落）。JS 只交 payload；唯一的展示入参是配对登录的非签名上下文（ADR-0208 §3），
   * 只在 Rust 判定为配对登录的批上渲染、标注来源，其余批带上就拒。与 iOS 同形。
   */
  internal suspend fun confirmAndSign(address: String, steps: List<BatchStep>, pairingContext: PairingContext?): List<StepSignature> {
    if (resolveKey(address) != VaultEntryKind.MASTER) {
      throw VaultException(VaultErrorCode.POLICY_REJECTED, "confirmation is for confirmed-tier keys", "TierMismatch")
    }
    pro.sigla.keyvault.core.prepareBatch(address, KeyRole.MASTER, steps).use { prepared ->
      // 策略拒先于版本门报出（与 iOS 同序）；之后才是与 BiometricGate.setAllowedAuthenticators 同一道 API 30 门
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
        throw VaultException(VaultErrorCode.DEVICE_UNSUPPORTED, "Android 11 (API 30) or newer is required")
      }
      val content = try {
        ConfirmationContentBuilder.build(
          previews = prepared.steps().map { it.preview.toConfirmationPreview() },
          // 系统语言，不取 App 内语言：后者由 JS 决定，属于威胁面（与 iOS `Locale.preferredLanguages` 同口径）
          strings = NativeSigningStrings.forLocale(Resources.getSystem().configuration.locales[0].toLanguageTag()),
          // 查询失败按「外部 agent」展示：宁可多一道红色警示
          isLocalAgent = { agent -> runCatching { store.contains(VaultEntryKind.SILENT, agent) }.getOrDefault(false) },
          pairingContext = pairingContext,
        )
      } catch (error: ConfirmationContentException) {
        throw VaultException(VaultErrorCode.INTERNAL, "no native text for ${error.missing}", "ConfirmationContent")
      } catch (error: PairingContextException) {
        throw VaultException(VaultErrorCode.INVALID_REQUEST, error.reason, "PairingContext")
      }
      val host = activity() ?: throw SigningConfirmation.unavailable("no foreground activity for the signing confirmation")
      // CryptoObject 要求 cipher 在认证前 init（Keystore 只放行认证绑定的这一个 cipher），故先于确认面备好；不碰明文
      val unwrap = store.prepareMasterUnwrap(VaultEntryKind.MASTER, address)
      val authenticated = SigningConfirmation.confirm(host, content, unwrap.cipher)
      val blob = unwrap.open(authenticated)
      try {
        return pro.sigla.keyvault.core.signBatch(prepared, blob)
      } finally {
        blob.fill(0)
      }
    }
  }

  // ───────── 云备份（ADR-0183：App 级开关 + 非对称封装） ─────────

  /** 落点是否可用：可用 ⇒ provider；不可用 ⇒ 原因。不弹任何 UI（授权要到第一次读写才知道）。 */
  fun cloudBackupAvailability(): Pair<String?, String?> = try {
    CloudBackupFiles.resolveStore(context, activity, interactive = false).provider to null
  } catch (error: VaultException) {
    null to (error.detail ?: "Unsupported")
  }

  /**
   * 云端清单：有没有密钥文件 + 各条目的明文头。格式不认识的文件（旧格式 / 损坏 / 头与文件名对不上）不列；读不到（离线 / 缺授权）
   * 直接抛——调用方据「清单里没有」回退备份状态，读失败不能被当成「没有」。`interactive = false`（后台核对）时缺授权不拉起授权面。
   */
  suspend fun listCloudBackups(interactive: Boolean): CloudListing {
    val cloud = CloudBackupFiles.resolveStore(context, activity, interactive)
    var hasKeyFile = false
    val entries = mutableListOf<BackupEntryInfo>()
    for (name in cloud.listFiles()) {
      if (name == CloudBackupFiles.KEY_FILE) {
        hasKeyFile = true
        continue
      }
      entryInfo(String(cloud.read(name), Charsets.UTF_8), name)?.let(entries::add)
    }
    return CloudListing(cloud.provider, hasKeyFile, entries)
  }

  /**
   * 打开云备份开关（与 iOS 同形）：云端已有密钥文件 ⇒ 用密码解开沿用；没有 ⇒ 新生成（弱密码即拒、什么都不封）。之后逐个读出
   * `wallets` 的秘密，连同元数据封装上传；新生成的密钥文件最后写（提交点），成功后本机钉公钥、存签名私钥。
   * ⚠️ 与 iOS 的差异：Keystore 确认档 key 每次解包都要一次认证（无时间窗），故这里按钱包数各弹一次认证，不是一次。
   */
  suspend fun enableCloudBackup(
    passwordHandle: String,
    wallets: List<BackupWalletMetadata>,
    reason: String,
  ): Boolean {
    val password = SecretInputStore.borrow(passwordHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
    try {
      val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
      val passwordText = String(password, Charsets.UTF_8)
      val joined = cloud.listFiles().contains(CloudBackupFiles.KEY_FILE)
      val publicKeys: BackupPublicKeys
      val signingKeyBlob: ByteArray
      var newKeyFile: String? = null
      if (joined) {
        val keyFile = String(cloud.read(CloudBackupFiles.KEY_FILE), Charsets.UTF_8)
        val unlocked = pro.sigla.keyvault.core.unlockBackupKeys(keyFile, passwordText, null)
        publicKeys = unlocked.publicKeys()
        signingKeyBlob = unlocked.signingKeyBlob()
      } else {
        val created = pro.sigla.keyvault.core.createBackupKeys(passwordText)
        publicKeys = created.publicKeys
        signingKeyBlob = created.signingKeyBlob
        newKeyFile = created.keyFileJson
      }
      try {
        val files = mutableListOf<Pair<String, ByteArray>>()
        for (metadata in wallets) files += sealWallet(metadata, publicKeys, signingKeyBlob, reason)
        for ((name, data) in files) cloud.write(name, data)
        newKeyFile?.let { cloud.write(CloudBackupFiles.KEY_FILE, it.toByteArray(Charsets.UTF_8)) }
        pinBackupKeys(publicKeys, signingKeyBlob)
        // 全部刚上传过：队列里残留的（上一套密钥封的）作废
        outbox.clear()
      } finally {
        signingKeyBlob.fill(0)
      }
      return joined
    } finally {
      password.fill(0)
    }
  }

  /** 开关开着时把一个钱包补进备份（秘密 + 元数据）：一次认证读秘密，用钉住的公钥与签名私钥封装上传，不要密码。 */
  suspend fun backUpWallet(metadata: BackupWalletMetadata, reason: String) {
    val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
    val (publicKeys, signingKeyBlob) = pinnedBackupKeys()
    try {
      for ((name, data) in sealWallet(metadata, publicKeys, signingKeyBlob, reason)) cloud.write(name, data)
    } finally {
      signingKeyBlob.fill(0)
    }
  }

  /**
   * 开关开着时把非秘密条目排进待上传队列（ADR-0183 决策 4，与 iOS 同形）：元数据用钉住的公钥 + 签名私钥重封。不读秘密、不弹认证、不碰云端。元数据只封金库里有的钱包、种类要对得上；整批先封好再入队。
   */
  fun queueCloudBackupEntries(wallets: List<BackupWalletMetadata>) {
    val (publicKeys, signingKeyBlob) = pinnedBackupKeys()
    try {
      val files = mutableListOf<Pair<String, ByteArray>>()
      for (metadata in wallets) {
        requireWallet(metadata.vaultId, metadata.kind)
        val sealed = pro.sigla.keyvault.core.sealBackupWalletMetadata(metadata, publicKeys.encryptionPublicKey, signingKeyBlob)
        files += CloudBackupFiles.name(sealed.info) to sealed.fileJson.toByteArray(Charsets.UTF_8)
      }
      for ((name, data) in files) outbox.put(name, data)
    } finally {
      signingKeyBlob.fill(0)
    }
  }

  /**
   * 上传待上传队列：只搬已封好的字节，不读秘密、不弹认证、不拉起授权面。按序传，第一个失败即停；云端失败不抛——没传成的留在
   * 队列，作为 `pending` 报出，下次回前台 / 网络恢复再传。
   */
  suspend fun flushCloudBackupQueue(): Pair<List<QueuedCloudEntry>, List<QueuedCloudEntry>> {
    val queued = outbox.entries().mapNotNull { (name, operation) ->
      val entry = queuedEntry(name, operation)
      if (entry == null) outbox.drop(name) // 认不出的队列文件（损坏）：留着也永远传不上去
      entry?.let { Triple(name, operation, it) }
    }
    if (queued.isEmpty()) return emptyList<QueuedCloudEntry>() to emptyList()
    val uploaded = mutableListOf<QueuedCloudEntry>()
    val cloud = try {
      CloudBackupFiles.resolveStore(context, activity, interactive = false)
    } catch (_: VaultException) {
      null
    }
    if (cloud != null) {
      for ((name, operation, entry) in queued) {
        // 云端失败只是「这次没传成」；协程取消（CancellationException）照常往上抛
        val done = try {
          when (operation) {
            is CloudBackupOutbox.Operation.Write -> cloud.write(name, operation.data)
            is CloudBackupOutbox.Operation.Remove -> cloud.delete(name)
          }
          true
        } catch (error: kotlin.coroutines.cancellation.CancellationException) {
          throw error
        } catch (_: Exception) {
          false
        }
        if (!done) break
        outbox.complete(name, operation)
        uploaded += entry
      }
    }
    return uploaded to queued.drop(uploaded.size).map { it.third }
  }

  /** 队列文件 → 上报 JS 的条目：写入读明文头（头与文件名对不上的不认）；删除项不再有。 */
  private fun queuedEntry(name: String, operation: CloudBackupOutbox.Operation): QueuedCloudEntry? = when (operation) {
    is CloudBackupOutbox.Operation.Write ->
      entryInfo(String(operation.data, Charsets.UTF_8), name)?.let { QueuedCloudEntry(it.vaultId, entryKindName(it.kind), removal = false) }
    // 备份里没有会被删的条目了：残留的删除队列项认不出，交给 flush 丢掉
    is CloudBackupOutbox.Operation.Remove -> null
  }

  /**
   * 开关开着（本机钉着备份密钥）时把刚落金库的秘密当场封进待上传队列（ADR-0183 决策 3）：秘密此刻就在手里，不再读一次、不弹认证。
   * 封不成不拖垮新建与导入——返回 false，壳照「开关关着」带进备份选择。`secret` 由本函数清零。
   */
  private fun queueNewSecret(secret: BackupSecret, vaultId: String): Boolean {
    try {
      if (!store.contains(VaultEntryKind.BACKUP_KEYS, BACKUP_KEYS_ID)) return false
      val (publicKeys, signingKeyBlob) = runCatching { pinnedBackupKeys() }.getOrNull() ?: return false
      try {
        val sealed = pro.sigla.keyvault.core.sealBackupSecret(secret, publicKeys.encryptionPublicKey, signingKeyBlob)
        if (!sealed.info.vaultId.equals(vaultId, ignoreCase = true)) return false
        outbox.put(CloudBackupFiles.name(sealed.info), sealed.fileJson.toByteArray(Charsets.UTF_8))
        return true
      } catch (_: Exception) {
        return false
      } finally {
        signingKeyBlob.fill(0)
      }
    } finally {
      wipe(secret)
    }
  }

  /** 金库里有这个钱包、种类与声明的一致。不读条目、不弹认证。 */
  private fun requireWallet(vaultId: String, kind: BackupKind) {
    val isSeed = store.contains(VaultEntryKind.SEED, vaultId)
    if (!isSeed && !store.contains(VaultEntryKind.MASTER, vaultId)) {
      throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "vault seed not found")
    }
    if (isSeed != (kind == BackupKind.SEED)) {
      throw VaultException(VaultErrorCode.INVALID_REQUEST, "wallet kind does not match the vault", "WalletKind")
    }
  }

  /**
   * 一次密码恢复全部（与 iOS 同形）：密码解开密钥文件 → 逐条验签解封（单条被拒只计数跳过）→ 秘密落金库，seed 按元数据的派生索引
   * （并上 index 0）逐个派生落盘 → 本机钉这套公钥、存签名私钥。写金库条目不需要 user presence；密码就是这道门。
   */
  suspend fun restoreCloudBackups(passwordHandle: String): CloudRestoreAll {
    val password = SecretInputStore.borrow(passwordHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
    try {
      device.requireSecureDevice()
      val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
      val names = cloud.listFiles()
      if (!names.contains(CloudBackupFiles.KEY_FILE)) {
        throw VaultException(VaultErrorCode.BACKUP_NOT_FOUND, "cloud backup not found")
      }
      val keyFile = String(cloud.read(CloudBackupFiles.KEY_FILE), Charsets.UTF_8)
      val unlocked = pro.sigla.keyvault.core.unlockBackupKeys(keyFile, String(password, Charsets.UTF_8), null)
      val secrets = mutableListOf<Pair<BackupEntryInfo, BackupSecret>>()
      try {
        val metadata = mutableMapOf<String, BackupWalletMetadata>()
        var rejected = 0
        for (name in names) {
          if (name == CloudBackupFiles.KEY_FILE) continue
          val file = String(cloud.read(name), Charsets.UTF_8)
          if (entryInfo(file, name) == null) continue
          val opened = try {
            unlocked.openEntry(file)
          } catch (_: Exception) {
            rejected += 1
            continue
          }
          when (opened) {
            is OpenedBackupEntry.Secret -> secrets += opened.info to opened.secret
            is OpenedBackupEntry.WalletMetadata -> metadata[opened.info.vaultId.lowercase()] = opened.metadata
          }
        }
        val wallets = secrets.sortedBy { it.first.sealedAtMs }.map { (info, secret) ->
          persistRestored(secret, metadata[info.vaultId.lowercase()])
        }
        val signingKeyBlob = unlocked.signingKeyBlob()
        try {
          pinBackupKeys(unlocked.publicKeys(), signingKeyBlob)
        } finally {
          signingKeyBlob.fill(0)
        }
        return CloudRestoreAll(wallets, rejected)
      } finally {
        secrets.forEach { wipe(it.second) }
      }
    } finally {
      password.fill(0)
    }
  }

  /** 删云端这个钱包的备份（秘密 + 元数据两个文件，不碰本机金库）。文件不存在不算错。`interactive=false` 缺授权即抛、不拉起授权面。 */
  suspend fun deleteCloudBackup(vaultId: String, interactive: Boolean) {
    // 先撤队列：云端没删成也不会被之后的上传带回来
    outbox.drop(CloudBackupFiles.secret(vaultId))
    outbox.drop(CloudBackupFiles.walletMetadata(vaultId))
    val cloud = CloudBackupFiles.resolveStore(context, activity, interactive)
    cloud.delete(CloudBackupFiles.secret(vaultId))
    cloud.delete(CloudBackupFiles.walletMetadata(vaultId))
  }

  /**
   * 关闭 App 级云备份开关（ADR-0183 决策 1，与 iOS 同序）：删云端**全部**备份文件——条目在先、密钥文件最后（中途失败云端仍是
   * 一套打得开的备份；开关仍开、可重试）——云端删干净后才删本机备份密钥。不读任何秘密、不弹认证。
   */
  suspend fun disableCloudBackup() {
    val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
    for (name in cloud.listFiles()) {
      if (name != CloudBackupFiles.KEY_FILE) cloud.delete(name)
    }
    cloud.delete(CloudBackupFiles.KEY_FILE)
    store.delete(VaultEntryKind.BACKUP_KEYS, BACKUP_KEYS_ID)
    outbox.clear()
  }

  /**
   * 验证备份密码（ADR-0183 决策 5，与 iOS 同形）：用密码解开云端密钥文件、核对解出的公钥对就是本机钉住的那套——错误密码、
   * 篡改、被换成别的一套一律 `ERR_VAULT_DECRYPTION_FAILED`（无 oracle）。不读秘密、不弹认证、不写云端。
   */
  suspend fun verifyBackupPassword(passwordHandle: String) {
    val password = SecretInputStore.borrow(passwordHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
    try {
      unlockPinnedKeyFile(String(password, Charsets.UTF_8)).second.close()
    } finally {
      password.fill(0)
    }
  }

  /** 修改备份密码（与 iOS 同序）：先判新密码策略 → 当前密码解开密钥文件 → 新密码重封同两把私钥、写回。条目不动、不弹认证。 */
  suspend fun changeBackupPassword(currentHandle: String, nextHandle: String) {
    val next = SecretInputStore.borrow(nextHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
    try {
      val nextText = String(next, Charsets.UTF_8)
      if (!pro.sigla.keyvault.core.assessBackupPassword(nextText).acceptable) {
        throw VaultException(VaultErrorCode.WEAK_PASSWORD, "backup password too weak")
      }
      val current = SecretInputStore.borrow(currentHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
      try {
        val (cloud, unlocked) = unlockPinnedKeyFile(String(current, Charsets.UTF_8))
        val keyFile = unlocked.use { it.rewrapKeyFile(nextText) }
        cloud.write(CloudBackupFiles.KEY_FILE, keyFile.toByteArray(Charsets.UTF_8))
      } finally {
        current.fill(0)
      }
    } finally {
      next.fill(0)
    }
  }

  /**
   * 忘记密码重置（与 iOS 同序）：判策略 → 新生成一套备份密钥 → 读出 `wallets` 的全部秘密，连同元数据封给新公钥 →
   * **先覆盖**：逐条上传、新密钥文件最后写（提交点）→ 本机钉新公钥、清待上传队列 → **后删**：其余条目（仅云端有、新密钥解不开）
   * 尽力删除，删不掉的计数回报。⚠️ 与 iOS 的差异同 `enableCloudBackup`：Keystore 每个钱包各一次认证。
   */
  suspend fun resetBackupPassword(
    passwordHandle: String,
    wallets: List<BackupWalletMetadata>,
    reason: String,
  ): Pair<Int, Int> {
    val password = SecretInputStore.borrow(passwordHandle, SecretInputStore.Kind.BACKUP_PASSWORD)
    try {
      val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
      val created = pro.sigla.keyvault.core.createBackupKeys(String(password, Charsets.UTF_8))
      val publicKeys = created.publicKeys
      val signingKeyBlob = created.signingKeyBlob
      try {
        val files = mutableListOf<Pair<String, ByteArray>>()
        for (metadata in wallets) files += sealWallet(metadata, publicKeys, signingKeyBlob, reason)
        // 已覆盖了条目再失败 ⇒ `PartialReset`：那些条目已封给新密钥、云端仍是旧密钥文件，两个密码都打不开（JS 据此回退云腿）
        val uploads = files + (CloudBackupFiles.KEY_FILE to created.keyFileJson.toByteArray(Charsets.UTF_8))
        for ((index, upload) in uploads.withIndex()) {
          try {
            cloud.write(upload.first, upload.second)
          } catch (error: VaultException) {
            if (index == 0) throw error
            throw VaultException(VaultErrorCode.CLOUD_IO, "cloud backup reset interrupted", "PartialReset")
          }
        }
        pinBackupKeys(publicKeys, signingKeyBlob)
        outbox.clear()
        val kept = files.map { it.first }.toSet() + CloudBackupFiles.KEY_FILE
        var removed = 0
        var leftover = 0
        // 清单读不到：不知道还剩几个旧文件，按至少一个报（调用方据此不清待删队列）；提交点已过，重置本身算成功
        val listed = runCatching { cloud.listFiles() }.getOrNull() ?: return 0 to 1
        for (name in listed.filterNot { it in kept }) {
          if (runCatching { cloud.delete(name) }.isSuccess) removed += 1 else leftover += 1
        }
        return removed to leftover
      } finally {
        signingKeyBlob.fill(0)
      }
    } finally {
      password.fill(0)
    }
  }

  fun discardSecretInput(handle: String) = SecretInputStore.discard(handle)

  /**
   * 用密码解开云端密钥文件、核对是本机钉住的那套。本机没有备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）；云端没有
   * 密钥文件 ⇒ `ERR_VAULT_BACKUP_NOT_FOUND`；错误密码 / 篡改 / 不是这套 ⇒ `ERR_VAULT_DECRYPTION_FAILED`。调用方负责 close。
   */
  private suspend fun unlockPinnedKeyFile(password: String): Pair<CloudBackupStore, pro.sigla.keyvault.core.UnlockedBackupKeys> {
    val (publicKeys, signingKeyBlob) = pinnedBackupKeys()
    signingKeyBlob.fill(0)
    val cloud = CloudBackupFiles.resolveStore(context, activity, interactive = true)
    if (!cloud.listFiles().contains(CloudBackupFiles.KEY_FILE)) {
      throw VaultException(VaultErrorCode.BACKUP_NOT_FOUND, "cloud backup not found")
    }
    val keyFile = String(cloud.read(CloudBackupFiles.KEY_FILE), Charsets.UTF_8)
    return cloud to pro.sigla.keyvault.core.unlockBackupKeys(keyFile, password, publicKeys)
  }

  /** 文件的明文头；不认识（旧格式 / 损坏）或头与文件名对不上 ⇒ null（不算条目，也不算被拒）。 */
  private fun entryInfo(file: String, name: String): BackupEntryInfo? =
    runCatching { pro.sigla.keyvault.core.inspectBackupEntry(file) }.getOrNull()
      ?.takeIf { CloudBackupFiles.name(it) == name }

  /** 一个钱包的两个条目：秘密（Rust 自算 `vaultId`，须与元数据声明的一致、种类也要对得上）+ 元数据。 */
  private suspend fun sealWallet(
    metadata: BackupWalletMetadata,
    keys: BackupPublicKeys,
    signingKeyBlob: ByteArray,
    reason: String,
  ): List<Pair<String, ByteArray>> {
    val secret = readBackupSecret(metadata.vaultId, metadata.kind, reason)
    try {
      val sealedSecret = pro.sigla.keyvault.core.sealBackupSecret(secret, keys.encryptionPublicKey, signingKeyBlob)
      if (!sealedSecret.info.vaultId.equals(metadata.vaultId, ignoreCase = true)) {
        throw VaultException(VaultErrorCode.INTERNAL, "sealed backup belongs to another wallet", "WalletMembership")
      }
      val sealedMetadata = pro.sigla.keyvault.core.sealBackupWalletMetadata(metadata, keys.encryptionPublicKey, signingKeyBlob)
      return listOf(
        CloudBackupFiles.name(sealedSecret.info) to sealedSecret.fileJson.toByteArray(Charsets.UTF_8),
        CloudBackupFiles.name(sealedMetadata.info) to sealedMetadata.fileJson.toByteArray(Charsets.UTF_8),
      )
    } finally {
      wipe(secret)
    }
  }

  /** 恢复出的秘密落金库：seed 按元数据的派生索引（并上 index 0）逐个派生落盘；导入私钥落那一把。 */
  private fun persistRestored(secret: BackupSecret, metadata: BackupWalletMetadata?): CloudRestoredWallet = when (secret) {
    is BackupSecret.Seed -> {
      val record = metadata?.takeIf { it.kind == BackupKind.SEED }
      val saved = record?.accounts.orEmpty().associateBy { it.index }
      val wallet = persistSeed(secret.entropy)
      val accounts = (saved.keys + 0u).toSortedSet().map { index ->
        val material = pro.sigla.keyvault.core.deriveMasterKey(secret.entropy, index)
        try {
          store.insert(VaultEntryKind.MASTER, material.address, material.keyBlob)
          CloudRestoredAccount(index.toInt(), material.address, saved[index]?.name, saved[index]?.hidden ?: false)
        } finally {
          material.keyBlob.fill(0)
        }
      }
      CloudRestoredWallet(wallet, BackupKind.SEED, record?.walletName, accounts)
    }
    is BackupSecret.ImportedKey -> {
      val material = pro.sigla.keyvault.core.importMasterKey(secret.privateKey)
      try {
        val inserted = store.insert(VaultEntryKind.MASTER, material.address, material.keyBlob)
        val name = metadata?.takeIf { it.kind == BackupKind.IMPORTED_KEY }?.accounts?.firstOrNull()?.name
        CloudRestoredWallet(
          WalletImport(material.address, material.address, alreadyExisted = !inserted),
          BackupKind.IMPORTED_KEY,
          null,
          listOf(CloudRestoredAccount(0, material.address, name, hidden = false)),
        )
      } finally {
        material.keyBlob.fill(0)
      }
    }
  }

  /** 被备份的秘密：seed 钱包读熵，导入私钥钱包读那把确认档 key 再取私钥。解条目即 user presence；种类以金库为准。 */
  private suspend fun readBackupSecret(vaultId: String, kind: BackupKind, reason: String): BackupSecret {
    requireWallet(vaultId, kind)
    if (kind == BackupKind.SEED) return BackupSecret.Seed(readConfirmed(VaultEntryKind.SEED, vaultId, reason))
    val blob = readConfirmed(VaultEntryKind.MASTER, vaultId, reason)
    try {
      return BackupSecret.ImportedKey(pro.sigla.keyvault.core.exportPrivateKey(blob))
    } finally {
      blob.fill(0)
    }
  }

  private fun wipe(secret: BackupSecret) = when (secret) {
    is BackupSecret.Seed -> secret.entropy.fill(0)
    is BackupSecret.ImportedKey -> secret.privateKey.fill(0)
  }

  /** 钉住备份公钥 + 存签名私钥：同一个金库条目（不弹认证；JS 写不到），整体替换。 */
  private fun pinBackupKeys(keys: BackupPublicKeys, signingKeyBlob: ByteArray) {
    val record = keys.encryptionPublicKey + keys.signingPublicKey + signingKeyBlob
    try {
      store.replace(VaultEntryKind.BACKUP_KEYS, BACKUP_KEYS_ID, record)
    } finally {
      record.fill(0)
    }
  }

  /** 本机这套备份密钥：钉住的公钥 + 签名私钥 blob（调用方用完清零）。没有 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。 */
  private fun pinnedBackupKeys(): Pair<BackupPublicKeys, ByteArray> {
    if (!store.contains(VaultEntryKind.BACKUP_KEYS, BACKUP_KEYS_ID)) {
      throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "cloud backup keys not found", "BackupKeys")
    }
    val record = store.readUnprotected(VaultEntryKind.BACKUP_KEYS, BACKUP_KEYS_ID)
    try {
      if (record.size <= 64) throw VaultException(VaultErrorCode.INTERNAL, "pinned backup keys are corrupt", "BackupKeys")
      return BackupPublicKeys(record.copyOfRange(0, 32), record.copyOfRange(32, 64)) to record.copyOfRange(64, record.size)
    } finally {
      record.fill(0)
    }
  }

  // ───────── 清单 / 删除 ─────────

  /** 金库里的 seed 与 key（备份密钥两条是内部条目，不列）。 */
  fun listEntries() = store.list().filter { (kind, _) -> !kind.name.startsWith("BACKUP_") }

  /** 这一条静默档 key 在不在。只查这一条，不列全库、不弹认证（与 iOS `hasSilentKey` 同形）。 */
  fun hasSilentKey(address: String) = store.contains(VaultEntryKind.SILENT, address)

  /** 删确认档 key / seed 是不可逆的毁钥动作：先过一次 user presence（解一次条目即认证）。静默档删除不弹。不存在不算错。 */
  suspend fun deleteKey(address: String, reason: String) {
    if (store.contains(VaultEntryKind.MASTER, address)) {
      readConfirmed(VaultEntryKind.MASTER, address, reason).fill(0)
      store.delete(VaultEntryKind.MASTER, address)
    }
    store.delete(VaultEntryKind.SILENT, address)
  }

  /**
   * 销毁整个本地钱包（SIGLA-1485）：只过**一次** user presence——解一次 seed（导入私钥钱包解那把 key）即认证，与条目的
   * 认证绑定 key 绑在一起；逐把解会按账户数弹认证，中途取消还会留下半个钱包。删之前核对 `addresses` 确属本钱包（seed 的前
   * `WALLET_ACCOUNT_LIMIT` 个派生地址 / 导入私钥自身），被攻破的 JS 不能借一次认证捎带删别的钱包的 key。
   * 认证在先、核对在后、删除最后：取消或核对不过即什么都不删。与 iOS 同形。
   */
  suspend fun destroyWallet(vaultId: String, addresses: List<String>, reason: String) {
    val requested = addresses.map { it.lowercase() }.toSet()
    if (store.contains(VaultEntryKind.SEED, vaultId)) {
      val entropy = readConfirmed(VaultEntryKind.SEED, vaultId, reason)
      try {
        val owned = (0 until WALLET_ACCOUNT_LIMIT).map { index ->
          val material = pro.sigla.keyvault.core.deriveMasterKey(entropy, index.toUInt())
          material.keyBlob.fill(0)
          material.address.lowercase()
        }.toSet()
        if (!owned.containsAll(requested)) {
          throw VaultException(VaultErrorCode.INVALID_REQUEST, "address does not belong to this wallet", "WalletMembership")
        }
      } finally {
        entropy.fill(0)
      }
    } else {
      if (!setOf(vaultId.lowercase()).containsAll(requested)) {
        throw VaultException(VaultErrorCode.INVALID_REQUEST, "address does not belong to this wallet", "WalletMembership")
      }
      if (!store.contains(VaultEntryKind.MASTER, vaultId)) return
      readConfirmed(VaultEntryKind.MASTER, vaultId, reason).fill(0)
    }
    for (address in requested) store.delete(VaultEntryKind.MASTER, address)
    store.delete(VaultEntryKind.SEED, vaultId)
  }

  /**
   * 重置钱包（SIGLA-1531）：只过**一次** user presence（纯认证面，不读任何条目），再删金库**全部**条目——seed、确认档 key、
   * 静默档 agent key、本机备份密钥（开关随之关），一把不留。云备份文件在云端，不碰（重置后可凭备份密码恢复）。
   * 认证在先、删除在后：取消 ⇒ 什么都不删。与 iOS 同形。
   */
  suspend fun destroyAll(reason: String) {
    confirmUserPresence(reason)
    for ((kind, id) in store.list()) store.delete(kind, id)
    // 备份密钥随金库清空了：队列里封给它的条目再也传不了
    outbox.clear()
  }

  suspend fun deleteSeed(vaultId: String, reason: String) {
    if (!store.contains(VaultEntryKind.SEED, vaultId)) return
    readConfirmed(VaultEntryKind.SEED, vaultId, reason).fill(0)
    store.delete(VaultEntryKind.SEED, vaultId)
  }

  // ───────── Debug ─────────

  fun stageSecretInput(kind: SecretInputStore.Kind, secret: String): String =
    SecretInputStore.stage(kind, secret.toByteArray(Charsets.UTF_8))

  // ───────── 内部 ─────────

  /** seed 先写、index-0 key 后写；后者失败回滚前者，不留半个钱包。已存在 ⇒ 不覆盖、报 alreadyExisted。 */
  private fun persistSeed(entropy: ByteArray): WalletImport {
    val material: VaultKeyMaterial = pro.sigla.keyvault.core.deriveMasterKey(entropy, 0u)
    try {
      val vaultId = material.address
      if (!store.insert(VaultEntryKind.SEED, vaultId, entropy)) return WalletImport(vaultId, vaultId, alreadyExisted = true)
      try {
        store.insert(VaultEntryKind.MASTER, vaultId, material.keyBlob)
      } catch (error: Throwable) {
        runCatching { store.delete(VaultEntryKind.SEED, vaultId) }
        throw error
      }
      return WalletImport(vaultId, vaultId, alreadyExisted = false)
    } finally {
      material.keyBlob.fill(0)
    }
  }

  private fun resolveKey(address: String): VaultEntryKind = when {
    store.contains(VaultEntryKind.MASTER, address) -> VaultEntryKind.MASTER
    store.contains(VaultEntryKind.SILENT, address) -> VaultEntryKind.SILENT
    else -> throw VaultException(VaultErrorCode.KEY_NOT_FOUND, "no vault key for this address")
  }

  /** 金库外签名器的本机门：只弹系统认证（生物识别或设备凭据），不碰任何 key。与建库同一道 API 30 门。 */
  suspend fun confirmUserPresence(reason: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      throw VaultException(VaultErrorCode.DEVICE_UNSUPPORTED, "Android 11 (API 30) or newer is required")
    }
    if (!device.passcodeSet()) throw VaultException(VaultErrorCode.DEVICE_NOT_SECURE, "device lock screen is not set")
    val host = activity() ?: throw VaultException(VaultErrorCode.AUTH_FAILED, "no foreground activity for authentication", "NoActivity")
    BiometricGate.verifyPresence(host, reason)
  }

  private suspend fun readConfirmed(kind: VaultEntryKind, id: String, reason: String): ByteArray {
    val unwrap = store.prepareMasterUnwrap(kind, id)
    val host = activity() ?: throw VaultException(VaultErrorCode.AUTH_FAILED, "no foreground activity for authentication", "NoActivity")
    val authenticated = BiometricGate.authenticate(host, unwrap.cipher, reason)
    return unwrap.open(authenticated)
  }

  companion object {
    /** 备份密钥条目的 id（全机一份）。 */
    private const val BACKUP_KEYS_ID = "current"

    /** 一粒 seed 最多挂几个派生账户（与 `@sigla/wallet` 的 `LOCAL_WALLET_ACCOUNT_LIMIT` 同值），挂着的索引恒在其内。 */
    const val WALLET_ACCOUNT_LIMIT = 10

    /** 原生输入 view 的即时格式判断（只回布尔给 JS）：助记词走 Rust 的 BIP-39 词表 + checksum，私钥走十六进制解码。 */
    fun isWellFormed(kind: SecretInputStore.Kind, input: ByteArray): Boolean = when (kind) {
      SecretInputStore.Kind.MNEMONIC ->
        runCatching { pro.sigla.keyvault.core.mnemonicEntropyFromPhrase(String(input, Charsets.UTF_8)).fill(0) }.isSuccess
      SecretInputStore.Kind.PRIVATE_KEY -> runCatching { decodePrivateKeyHex(input).fill(0) }.isSuccess
      SecretInputStore.Kind.BACKUP_PASSWORD -> input.isNotEmpty()
    }

    /** `0x` 可选、64 个十六进制字符；不合法一律 `ERR_VAULT_INVALID_PRIVATE_KEY`（不回显输入）。 */
    fun decodePrivateKeyHex(input: ByteArray): ByteArray {
      var start = 0
      var end = input.size
      while (start < end && (input[start] == ' '.code.toByte() || input[start] == '\n'.code.toByte())) start++
      while (end > start && (input[end - 1] == ' '.code.toByte() || input[end - 1] == '\n'.code.toByte())) end--
      if (end - start >= 2 && input[start] == '0'.code.toByte() && (input[start + 1].toInt() or 0x20) == 'x'.code) start += 2
      if (end - start != 64) throw VaultException(VaultErrorCode.INVALID_PRIVATE_KEY, "invalid private key")
      val out = ByteArray(32)
      for (i in 0 until 32) {
        val hi = asciiHexDigit(input[start + 2 * i].toInt())
        val lo = asciiHexDigit(input[start + 2 * i + 1].toInt())
        if (hi < 0 || lo < 0) {
          out.fill(0)
          throw VaultException(VaultErrorCode.INVALID_PRIVATE_KEY, "invalid private key")
        }
        out[i] = ((hi shl 4) or lo).toByte()
      }
      return out
    }

    /** 只认 ASCII `0-9a-fA-F`（`Character.digit` 会收全角数字，与 iOS 不一致）。 */
    fun asciiHexDigit(c: Int): Int = when (c) {
      in '0'.code..'9'.code -> c - '0'.code
      in 'a'.code..'f'.code -> c - 'a'.code + 10
      in 'A'.code..'F'.code -> c - 'A'.code + 10
      else -> -1
    }

    fun hex(bytes: ByteArray): String = "0x" + bytes.joinToString("") { "%02x".format(it) }
  }
}

private fun SigningPreview.toConfirmationPreview() = ConfirmationPreview(
  action = action,
  chainId = chainId,
  fields = fields.map { it.name to it.value },
  ownHyperEvmDestination = notes.any { it is PreviewNote.OwnHyperEvmDestination },
  pairingLogin = notes.firstNotNullOfOrNull { note ->
    (note as? PreviewNote.PairingLogin)?.summary?.let { PairingLoginNote(it.account, it.trading?.agentName) }
  },
  botAuthorization = notes.firstNotNullOfOrNull { note ->
    (note as? PreviewNote.BotAgentAuthorization)?.let {
      val kind = when (it.kind) {
        BotAuthorizationKind.ACTIVATE -> BotAuthorizationNote.Kind.ACTIVATE
        BotAuthorizationKind.ROTATE -> BotAuthorizationNote.Kind.ROTATE
        BotAuthorizationKind.REVOKE -> BotAuthorizationNote.Kind.REVOKE
      }
      BotAuthorizationNote(kind, it.validUntilMs)
    }
  },
  agentRemoval = notes.any { it is PreviewNote.AgentRemoval },
  summary = summary?.toIntentSummary(),
)

/** UniFFI `PreviewSummary` → 原生形态。逐枚举穷尽 when：Rust 新增意图 / 风险档 / 流向端而这里不补，编译不过。 */
private fun PreviewSummary.toIntentSummary(): IntentSummary {
  val mappedIntent = when (intent) {
    IntentKind.SIGN_IN -> IntentSummary.Intent.SIGN_IN
    IntentKind.CREATE_ACCOUNT_AND_SIGN_IN -> IntentSummary.Intent.CREATE_ACCOUNT_AND_SIGN_IN
    IntentKind.ENABLE_TRADING -> IntentSummary.Intent.ENABLE_TRADING
    IntentKind.AUTHORIZE_DEVICE_AGENT -> IntentSummary.Intent.AUTHORIZE_DEVICE_AGENT
    IntentKind.AUTHORIZE_BOT -> IntentSummary.Intent.AUTHORIZE_BOT
    IntentKind.REVOKE_BOT -> IntentSummary.Intent.REVOKE_BOT
    IntentKind.REMOVE_AGENT -> IntentSummary.Intent.REMOVE_AGENT
    IntentKind.APPROVE_BUILDER_FEE -> IntentSummary.Intent.APPROVE_BUILDER_FEE
    IntentKind.WITHDRAW_USDC -> IntentSummary.Intent.WITHDRAW_USDC
    IntentKind.WITHDRAW_USDC_CCTP -> IntentSummary.Intent.WITHDRAW_USDC_CCTP
    IntentKind.SEND_SPOT_TOKEN -> IntentSummary.Intent.SEND_SPOT_TOKEN
    IntentKind.SEND_ASSET -> IntentSummary.Intent.SEND_ASSET
    IntentKind.TRANSFER_TO_OWN_HYPER_EVM -> IntentSummary.Intent.TRANSFER_TO_OWN_HYPER_EVM
    IntentKind.TRANSFER_BETWEEN_PERPS_AND_SPOT -> IntentSummary.Intent.TRANSFER_BETWEEN_PERPS_AND_SPOT
    IntentKind.STAKING_DEPOSIT -> IntentSummary.Intent.STAKING_DEPOSIT
    IntentKind.STAKING_WITHDRAW -> IntentSummary.Intent.STAKING_WITHDRAW
    IntentKind.DELEGATE -> IntentSummary.Intent.DELEGATE
    IntentKind.UNDELEGATE -> IntentSummary.Intent.UNDELEGATE
    IntentKind.LINK_STAKING_ACCOUNT -> IntentSummary.Intent.LINK_STAKING_ACCOUNT
    IntentKind.CHANGE_ACCOUNT_MODE -> IntentSummary.Intent.CHANGE_ACCOUNT_MODE
    IntentKind.DEPOSIT_USDC -> IntentSummary.Intent.DEPOSIT_USDC
    IntentKind.APPROVE_USDC_FOR_CORE_DEPOSIT -> IntentSummary.Intent.APPROVE_USDC_FOR_CORE_DEPOSIT
    IntentKind.DEPOSIT_USDC_TO_CORE -> IntentSummary.Intent.DEPOSIT_USDC_TO_CORE
    IntentKind.MOVE_HYPE_TO_CORE -> IntentSummary.Intent.MOVE_HYPE_TO_CORE
  }
  val mappedRisk = when (risk) {
    RiskTier.LOW -> IntentSummary.Risk.LOW
    RiskTier.FUNDS_OUT -> IntentSummary.Risk.FUNDS_OUT
    RiskTier.GRANT_OR_IRREVERSIBLE -> IntentSummary.Risk.GRANT_OR_IRREVERSIBLE
  }
  fun endpoint(value: FlowEndpoint?) = value?.let {
    when (it) {
      FlowEndpoint.HYPERLIQUID -> IntentSummary.Endpoint.HYPERLIQUID
      FlowEndpoint.PERPS -> IntentSummary.Endpoint.PERPS
      FlowEndpoint.SPOT -> IntentSummary.Endpoint.SPOT
      FlowEndpoint.STAKING -> IntentSummary.Endpoint.STAKING
      FlowEndpoint.VALIDATOR -> IntentSummary.Endpoint.VALIDATOR
      FlowEndpoint.ARBITRUM -> IntentSummary.Endpoint.ARBITRUM
      FlowEndpoint.HYPER_EVM -> IntentSummary.Endpoint.HYPER_EVM
    }
  }
  return IntentSummary(
    intent = mappedIntent,
    risk = mappedRisk,
    amount = amount?.let { IntentSummary.Amount(it.value, it.unit) },
    from = endpoint(from),
    to = endpoint(to),
    destination = destination,
  )
}
