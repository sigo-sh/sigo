package pro.sigla.keyvault

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CancellationException
import pro.sigla.keyvault.core.BackupKind
import pro.sigla.keyvault.core.BatchStep
import pro.sigla.keyvault.core.CctpDepositIntent
import pro.sigla.keyvault.core.BackupAccount
import pro.sigla.keyvault.core.BackupEntryInfo
import pro.sigla.keyvault.core.BackupWalletMetadata
import pro.sigla.keyvault.core.EvmTransactionRequest
import pro.sigla.keyvault.core.LoginEnvironment
import pro.sigla.keyvault.core.StepSignature

// Expo Module 门面（JS 名 `SiglaKeyVault`）：只做 JS ↔ KeyVaultService 的类型搬运与错误映射。与 iOS SiglaKeyVaultModule.swift 同表。
// 返回 JS 的只有地址、签名、布尔与句柄；没有任何把助记词 / 私钥交给 JS 的函数（ADR-0177 决策 1）。
// 要弹 BiometricPrompt 的函数用 Coroutine（suspend），认证期间不占 JS 线程也不占模块队列。
private const val USER_AUTH_ENVIRONMENT_META = "pro.sigla.keyvault.USER_AUTH_ENVIRONMENT"

class SiglaKeyVaultModule : Module() {
  private val vault by lazy {
    val context = requireNotNull(appContext.reactContext) { "React context is not ready" }
    KeyVaultService(context.applicationContext) { appContext.currentActivity }
  }

  override fun definition() = ModuleDefinition {
    Name("SiglaKeyVault")

    AsyncFunction("getDeviceSecurity") {
      guarded {
        val status = vault.deviceSecurity()
        mapOf("passcodeSet" to status.passcodeSet, "securityLevel" to status.securityLevel, "biometry" to status.biometry)
      }
    }

    AsyncFunction("createMnemonicWallet") { wordCount: Int -> guarded { encode(vault.createMnemonicWallet(wordCount)) } }

    AsyncFunction("importMnemonic") { inputHandle: String -> guarded { encode(vault.importMnemonic(inputHandle)) } }

    AsyncFunction("importPrivateKey") { inputHandle: String -> guarded { encode(vault.importPrivateKey(inputHandle)) } }

    AsyncFunction("deriveAccount") Coroutine { vaultId: String, index: Int, reason: String ->
      guarded { vault.deriveAccount(vaultId, index, reason) }
    }

    AsyncFunction("createSilentKey") { guarded { vault.createSilentKey() } }

    // 静默档 agent 单签。确认档 key 在这里一律拒（`ConfirmationRequired`），只能走 `confirmAndSign`。
    AsyncFunction("signTypedData") { address: String, typedDataJson: String ->
      guarded { vault.signTypedData(address, typedDataJson) }
    }

    // 确认档唯一签名入口（SIGLA-1503，与 iOS 同签名）：收地址 + 整批 payload。签名内容全部来自 Rust preview × 编译期文案；
    // 唯一的展示入参是配对登录的非签名上下文（ADR-0208 §3，可空），原生只在 Rust 判定为配对登录的批上渲染并标注来源。
    // 返回与 `steps` 同序的签名 / 已签交易。
    AsyncFunction("confirmAndSign") Coroutine { address: String, steps: List<BatchStepInput>, pairing: PairingContextInput? ->
      guarded {
        vault.confirmAndSign(address, steps.map { it.toStep(::loginEnvironment) }, pairing?.toContext()).map(::encode)
      }
    }

    AsyncFunction("confirmUserPresence") Coroutine { reason: String -> guarded { vault.confirmUserPresence(reason) } }

    AsyncFunction("beginBackupSession") Coroutine { vaultId: String, reason: String ->
      guarded {
        val (sessionId, wordCount) = vault.beginBackupSession(vaultId, reason)
        mapOf("sessionId" to sessionId, "wordCount" to wordCount)
      }
    }

    AsyncFunction("beginKeyExportSession") Coroutine { address: String, reason: String ->
      guarded {
        val (sessionId, wordCount) = vault.beginKeyExportSession(address, reason)
        mapOf("sessionId" to sessionId, "wordCount" to wordCount)
      }
    }

    AsyncFunction("endBackupSession") { sessionId: String -> vault.endBackupSession(sessionId) }

    // 导出私钥的复制（ADR-0213）：原生凭会话 id 取私钥写剪贴板（标敏感、60 秒后清），私钥不过桥；助记词会话拒。
    AsyncFunction("copyKeyExportSession") { sessionId: String ->
      guarded {
        val context = requireNotNull(appContext.reactContext) { "React context is not ready" }
        SecretClipboard.copyPrivateKey(context.applicationContext, sessionId)
      }
    }.runOnQueue(Queues.MAIN)

    // 手抄备份的两个原生 view（SIGLA-1483）：凭会话 id 取词、自己渲染，在场期间窗口 FLAG_SECURE，无复制入口。
    View(MnemonicDisplayView::class) {
      Events("onSessionError")
      Prop("sessionId") { view: MnemonicDisplayView, sessionId: String -> view.sessionId = sessionId }
      Prop("textColor") { view: MnemonicDisplayView, color: Color -> view.textColor = color.toArgb() }
      Prop("mutedColor") { view: MnemonicDisplayView, color: Color -> view.mutedColor = color.toArgb() }
      Prop("surfaceColor") { view: MnemonicDisplayView, color: Color -> view.surfaceColor = color.toArgb() }
    }

    // 导出私钥的单块展示（ADR-0213）：凭会话 id 取 `0x…`、在场期间 FLAG_SECURE、不可选中。
    View(PrivateKeyDisplayView::class) {
      Events("onSessionError")
      Prop("sessionId") { view: PrivateKeyDisplayView, sessionId: String -> view.sessionId = sessionId }
      Prop("textColor") { view: PrivateKeyDisplayView, color: Color -> view.textColor = color.toArgb() }
    }

    View(MnemonicVerifyView::class) {
      Events("onResult", "onSessionError")
      Prop("sessionId") { view: MnemonicVerifyView, sessionId: String -> view.sessionId = sessionId }
      Prop("positions") { view: MnemonicVerifyView, positions: List<Int> -> view.positions = positions }
      Prop("prompts") { view: MnemonicVerifyView, prompts: List<String> -> view.prompts = prompts }
      Prop("textColor") { view: MnemonicVerifyView, color: Color -> view.textColor = color.toArgb() }
      Prop("mutedColor") { view: MnemonicVerifyView, color: Color -> view.mutedColor = color.toArgb() }
      Prop("surfaceColor") { view: MnemonicVerifyView, color: Color -> view.surfaceColor = color.toArgb() }
      Prop("accentColor") { view: MnemonicVerifyView, color: Color -> view.accentColor = color.toArgb() }
      Prop("accentTextColor") { view: MnemonicVerifyView, color: Color -> view.accentTextColor = color.toArgb() }
    }

    // 导入助记词 / 私钥的原生输入 view（SIGLA-1485）：JS 只收两个布尔，提交时 `stage` 换一次性句柄（视图函数默认跑主线程）。
    View(SecretInputView::class) {
      Events("onInputState")
      Prop("kind") { view: SecretInputView, kind: String ->
        view.kind = SecretInputStore.Kind.fromWire(kind) ?: SecretInputStore.Kind.MNEMONIC
      }
      Prop("placeholder") { view: SecretInputView, text: String -> view.placeholder = text }
      Prop("textColor") { view: SecretInputView, color: Color -> view.textColor = color.toArgb() }
      Prop("placeholderColor") { view: SecretInputView, color: Color -> view.placeholderColor = color.toArgb() }
      Prop("surfaceColor") { view: SecretInputView, color: Color -> view.surfaceColor = color.toArgb() }
      // 显示 / 隐藏切换只在 iOS（secure 文本框挡第三方键盘的配套，SIGLA-1494）；Android 的输入法由用户选，两端同一 JS 签名，收下即忽略
      Prop("revealLabel") { _: SecretInputView, _: String -> }
      Prop("concealLabel") { _: SecretInputView, _: String -> }
      AsyncFunction("stage") { view: SecretInputView -> guarded { view.stage() } }
      AsyncFunction("clear") { view: SecretInputView -> view.reset() }
    }

    // 云备份（ADR-0183）：密钥生成 / 封装 / 打开 / 搬运都在原生——JS 只传密码句柄与非秘密元数据（账户名、隐藏），
    // 收清单头部、地址与恢复出的元数据。没有任何把秘密或备份密钥交给 JS 的出口。
    AsyncFunction("cloudBackupAvailability") {
      val (provider, reason) = vault.cloudBackupAvailability()
      if (provider != null) mapOf("available" to true, "provider" to provider)
      else mapOf("available" to false, "reason" to (reason ?: "Unsupported"))
    }

    AsyncFunction("listCloudBackups") Coroutine { interactive: Boolean ->
      guarded {
        val listing = vault.listCloudBackups(interactive)
        mapOf("provider" to listing.provider, "keyFile" to listing.hasKeyFile, "entries" to listing.entries.map(::encode))
      }
    }

    AsyncFunction("enableCloudBackup") Coroutine { passwordHandle: String, wallets: List<BackupWalletInput>, reason: String ->
      guarded {
        val joined = vault.enableCloudBackup(passwordHandle, wallets.map { it.toMetadata() }, reason)
        mapOf("joined" to joined)
      }
    }

    AsyncFunction("backUpWalletToCloud") Coroutine { wallet: BackupWalletInput, reason: String ->
      guarded { vault.backUpWallet(wallet.toMetadata(), reason) }
    }

    // 静默入备份（ADR-0183 决策 3 / 4）：排非秘密条目（元数据）+ 上传整个队列。都不读秘密、不弹认证。
    AsyncFunction("queueCloudBackupEntries") { wallets: List<BackupWalletInput> ->
      guarded { vault.queueCloudBackupEntries(wallets.map { it.toMetadata() }) }
    }

    AsyncFunction("flushCloudBackupQueue") Coroutine { ->
      guarded {
        val (uploaded, pending) = vault.flushCloudBackupQueue()
        mapOf("uploaded" to uploaded.map(::encode), "pending" to pending.map(::encode))
      }
    }

    AsyncFunction("restoreCloudBackups") Coroutine { passwordHandle: String ->
      guarded {
        val restored = vault.restoreCloudBackups(passwordHandle)
        mapOf(
          "wallets" to restored.wallets.map(::encode),
          "rejectedEntries" to restored.rejectedEntries,
        )
      }
    }

    AsyncFunction("deleteCloudBackup") Coroutine { vaultId: String, interactive: Boolean ->
      guarded { vault.deleteCloudBackup(vaultId, interactive) }
    }

    AsyncFunction("disableCloudBackup") Coroutine { ->
      guarded { vault.disableCloudBackup() }
    }

    // 备份密码（ADR-0183 决策 5）：验证 / 修改不读秘密、不弹认证；重置读出本机全部秘密重封。
    AsyncFunction("verifyBackupPassword") Coroutine { passwordHandle: String ->
      guarded { vault.verifyBackupPassword(passwordHandle) }
    }

    AsyncFunction("changeBackupPassword") Coroutine { currentHandle: String, nextHandle: String ->
      guarded { vault.changeBackupPassword(currentHandle, nextHandle) }
    }

    AsyncFunction("resetBackupPassword") Coroutine { passwordHandle: String, wallets: List<BackupWalletInput>, reason: String ->
      guarded {
        val (removed, leftover) = vault.resetBackupPassword(passwordHandle, wallets.map { it.toMetadata() }, reason)
        mapOf("removedEntries" to removed, "leftoverEntries" to leftover)
      }
    }

    AsyncFunction("discardSecretInput") { handle: String -> vault.discardSecretInput(handle) }

    // Drive 授权面（AuthorizationClient 的 PendingIntent）结果回流
    OnActivityResult { _, payload -> DriveAuthorization.onActivityResult(payload.requestCode, payload.resultCode, payload.data) }

    View(PasswordInputView::class) {
      Events("onPasswordState")
      Prop("mode") { view: PasswordInputView, mode: String ->
        view.mode = PasswordInputView.Mode.fromWire(mode) ?: PasswordInputView.Mode.ENTER
      }
      Prop("placeholder") { view: PasswordInputView, text: String -> view.placeholder = text }
      Prop("confirmPlaceholder") { view: PasswordInputView, text: String -> view.confirmPlaceholder = text }
      Prop("textColor") { view: PasswordInputView, color: Color -> view.textColor = color.toArgb() }
      Prop("placeholderColor") { view: PasswordInputView, color: Color -> view.placeholderColor = color.toArgb() }
      Prop("surfaceColor") { view: PasswordInputView, color: Color -> view.surfaceColor = color.toArgb() }
      AsyncFunction("stage") { view: PasswordInputView -> guarded { view.stage() } }
      AsyncFunction("clear") { view: PasswordInputView -> view.reset() }
    }

    AsyncFunction("listEntries") {
      guarded { vault.listEntries().map { (kind, id) -> mapOf("kind" to kind.wire, "id" to id) } }
    }

    AsyncFunction("hasSilentKey") { address: String ->
      guarded { vault.hasSilentKey(address) }
    }

    AsyncFunction("deleteKey") Coroutine { address: String, reason: String -> guarded { vault.deleteKey(address, reason) } }

    AsyncFunction("deleteSeed") Coroutine { vaultId: String, reason: String -> guarded { vault.deleteSeed(vaultId, reason) } }

    AsyncFunction("destroyAll") Coroutine { reason: String -> guarded { vault.destroyAll(reason) } }

    AsyncFunction("destroyWallet") Coroutine { vaultId: String, addresses: List<String>, reason: String ->
      guarded { vault.destroyWallet(vaultId, addresses, reason) }
    }

    // 只在 debuggable 包可用：Release 包里调用即抛（Kotlin 侧无编译期开关，按 FLAG_DEBUGGABLE 运行时判）。
    AsyncFunction("debugStageSecretInput") { kind: String, secret: String ->
      val context = requireNotNull(appContext.reactContext)
      if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) {
        throw VaultException(VaultErrorCode.DEVICE_UNSUPPORTED, "debug-only function", "DebugOnly")
      }
      val inputKind = SecretInputStore.Kind.fromWire(kind)
        ?: throw VaultException(VaultErrorCode.INVALID_REQUEST, "unknown secret input kind", "InputKind")
      vault.stageSecretInput(inputKind, secret)
    }
  }

  /**
   * 构建环境：config plugin 按构建期 `EXPO_PUBLIC_HL_NETWORK` 写进 manifest 的 `<meta-data
   * pro.sigla.keyvault.USER_AUTH_ENVIRONMENT>`（iOS 同值落 `Info.plist` 的 `SiglaUserAuthEnvironment`）。
   * 缺失 / 非法 ⇒ 拒（失败关闭：不猜环境）。JS 改不了 APK 里的 manifest。
   */
  private fun loginEnvironment(): LoginEnvironment {
    val context = requireNotNull(appContext.reactContext) { "React context is not ready" }
    @Suppress("DEPRECATION") // 33+ 的 ApplicationInfoFlags 重载语义相同；minSdk 24 用旧签名
    val meta = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    return when (meta?.getString(USER_AUTH_ENVIRONMENT_META)) {
      "testnet" -> LoginEnvironment.TESTNET
      "mainnet" -> LoginEnvironment.MAINNET
      else -> throw VaultException(VaultErrorCode.POLICY_REJECTED, "user login environment is not configured", "LoginNotAllowed")
    }
  }

  private inline fun <T> guarded(body: () -> T): T =
    try {
      body()
    } catch (cancelled: CancellationException) {
      // 协程取消（JS 侧放弃等待 / 模块销毁）必须原样上抛，不能被包成 ERR_VAULT_INTERNAL
      throw cancelled
    } catch (error: Throwable) {
      throw VaultException.wrap(error)
    }

  // 毫秒时间戳 < 2^53，Double 过桥无损
  /** 明文头的钱包名（v1 文件 / 没起名 = 缺省）。 */
  private fun encode(info: BackupEntryInfo) =
    mapOf(
      "vaultId" to info.vaultId,
      "kind" to entryKindName(info.kind),
      // 毫秒时间戳 < 2^53，Double 过桥无损
      "sealedAt" to info.sealedAtMs.toDouble(),
    )

  private fun encode(restored: CloudRestoredWallet) =
    buildMap<String, Any> {
      put("vaultId", restored.wallet.vaultId)
      put("kind", encode(restored.kind))
      put("alreadyExisted", restored.wallet.alreadyExisted)
      put(
        "accounts",
        restored.accounts.map { account ->
          buildMap<String, Any> {
            put("index", account.index)
            put("address", account.address)
            put("hidden", account.hidden)
            account.name?.let { put("name", it) }
          }
        },
      )
      restored.walletName?.let { put("walletName", it) }
    }

  private fun encode(kind: BackupKind) = when (kind) {
    BackupKind.SEED -> "seed"
    BackupKind.IMPORTED_KEY -> "importedKey"
  }

  private fun encode(signature: StepSignature) = when (signature) {
    is StepSignature.TypedData -> mapOf("kind" to "typedData", "signature" to KeyVaultService.hex(signature.signature))
    is StepSignature.EvmTransaction -> mapOf(
      "kind" to "evmTransaction",
      "rawTransaction" to KeyVaultService.hex(signature.transaction.rawTransaction),
      "hash" to signature.transaction.hash,
    )
    // SIWE 登录步骤（SIGLA-1630 / SIGLA-1702）：65 B EIP-191 签名
    is StepSignature.PersonalMessage ->
      mapOf("kind" to "personalMessage", "signature" to KeyVaultService.hex(signature.signature))
  }

  private fun encode(entry: QueuedCloudEntry) =
    mapOf("vaultId" to entry.vaultId, "kind" to entry.kind, "removal" to entry.removal)

  private fun encode(result: WalletImport) =
    mapOf(
      "vaultId" to result.vaultId,
      "address" to result.address,
      "alreadyExisted" to result.alreadyExisted,
      "backupQueued" to result.backupQueued,
    )
}

/**
 * 配对登录的非签名上下文（ADR-0208 §3）：server `scan` 报来的电脑信息与顶替对象 + 本机账户名。全部可缺；原生面标注
 * 来源、不与签名字段混排，Rust 不为其背书。顶替对象的 agent 名由原生与签名内容核对。与 iOS 同表。
 */
class PairingContextInput : Record {
  @Field val computer: String? = null
  @Field val city: String? = null
  @Field val sameNetwork: Boolean? = null
  @Field val accountName: String? = null
  @Field val replacedComputer: String? = null
  @Field val replacedAgentName: String? = null

  internal fun toContext() = PairingContext(computer, city, sameNetwork, accountName, replacedComputer, replacedAgentName)
}

/**
 * 原子批签的一步（与 Rust `BatchStep` 一一对应）：`kind` 选定一种 payload，必须恰好带那一种、其余为空。
 * 只有 payload 字段——JS 多塞的任何键（如展示文案）被 Record 解码直接丢弃，没有渲染入口。与 iOS 同表。
 */
class BatchStepInput : Record {
  @Field val kind: String = ""
  @Field val typedDataJson: String? = null
  @Field val transaction: EvmTransactionInput? = null
  @Field val intent: CctpDepositIntentInput? = null
  /** Sigla 用户登录 SIWE 原文 + 将要兑换的挑战 ID（SIGLA-1702）。构建环境不是入参：原生从 manifest 读。 */
  @Field val message: String? = null
  @Field val requestId: String? = null
  /** Sigla Bot 委托授权（SIGLA-1828）：服务端签发的 `BotAgentAuthorization` 请求原文 + attestation 签名，与 `typedDataJson` 一起交 Rust 验签。 */
  @Field val authorizationJson: String? = null
  @Field val attestation: String? = null

  fun toStep(loginEnvironment: () -> LoginEnvironment): BatchStep {
    val json = typedDataJson
    val tx = transaction
    val cctp = intent
    val login = message
    val challenge = requestId
    val authorization = authorizationJson
    val attested = attestation
    val noBot = authorization == null && attested == null
    return when {
      kind == "typedData" && json != null && tx == null && cctp == null && login == null && challenge == null && noBot ->
        BatchStep.TypedData(json)
      kind == "botAgentApproval" && json != null && authorization != null && attested != null && tx == null && cctp == null &&
        login == null && challenge == null ->
        BatchStep.BotAgentApproval(json, authorization, attested)
      kind == "evmTransaction" && tx != null && json == null && cctp == null && login == null && challenge == null && noBot ->
        BatchStep.EvmTransaction(tx.toRequest())
      kind == "cctpDepositIntent" && cctp != null && json == null && tx == null && login == null && challenge == null && noBot ->
        BatchStep.CctpDepositIntent(cctp.toIntent())
      kind == "siweLogin" && login != null && challenge != null && json == null && tx == null && cctp == null && noBot ->
        BatchStep.SiweLogin(login, challenge, loginEnvironment())
      else -> throw VaultException(VaultErrorCode.INVALID_REQUEST, "batch step must carry exactly its kind's payload", "BatchStep")
    }
  }
}

/** 云备份元数据里的一个账户（非秘密：派生索引、账户名、隐藏状态）。 */
class BackupAccountInput : Record {
  @Field val index: Int = 0
  @Field val name: String? = null
  @Field val hidden: Boolean = false
}

/** 一个本地钱包的云备份元数据（与 Rust `BackupWalletMetadata` 一一对应）。秘密不在这里：原生按 `vaultId` 自己读金库。 */
class BackupWalletInput : Record {
  @Field val vaultId: String = ""
  @Field val kind: String = ""
  @Field val walletName: String? = null
  @Field val accounts: List<BackupAccountInput> = emptyList()

  fun toMetadata(): BackupWalletMetadata {
    val backupKind = when (kind) {
      "seed" -> BackupKind.SEED
      "importedKey" -> BackupKind.IMPORTED_KEY
      else -> throw VaultException(VaultErrorCode.INVALID_REQUEST, "unknown wallet kind", "WalletKind")
    }
    return BackupWalletMetadata(
      vaultId,
      backupKind,
      walletName,
      accounts.map { account ->
        if (account.index < 0) throw VaultException(VaultErrorCode.INVALID_REQUEST, "invalid derivation index", "DerivationIndex")
        BackupAccount(account.index.toUInt(), account.name, account.hidden)
      },
    )
  }
}

/** CCTP 入金意图（SIGLA-1500）：数量一律十进制字符串。授权 nonce / 有效期 / calldata 由 Rust 生成，这里没有对应字段。 */
class CctpDepositIntentInput : Record {
  @Field val chainId: String = ""
  @Field val amount: String = ""
  @Field val maxFee: String = ""
  @Field val nonce: String = ""
  @Field val gasLimit: String = ""
  @Field val maxFeePerGas: String = ""
  @Field val maxPriorityFeePerGas: String = ""

  fun toIntent(): CctpDepositIntent {
    val chain = chainId.toULongOrNull()
    val n = nonce.toULongOrNull()
    val gas = gasLimit.toULongOrNull()
    if (chain == null || n == null || gas == null) {
      throw VaultException(VaultErrorCode.INVALID_REQUEST, "chainId / nonce / gasLimit must be u64 decimal strings", "Intent")
    }
    return CctpDepositIntent(chain, amount, maxFee, n, gas, maxFeePerGas, maxPriorityFeePerGas)
  }
}

/** JS 传入的 EIP-1559 交易：数量一律十进制字符串（u64 / u256 都不经 JS number），data 为 0x hex。 */
class EvmTransactionInput : Record {
  @Field val chainId: String = ""
  @Field val nonce: String = ""
  @Field val gasLimit: String = ""
  @Field val maxFeePerGas: String = ""
  @Field val maxPriorityFeePerGas: String = ""
  @Field val to: String = ""
  @Field val value: String = ""
  @Field val data: String = "0x"

  fun toRequest(): EvmTransactionRequest {
    val chain = chainId.toULongOrNull()
    val n = nonce.toULongOrNull()
    val gas = gasLimit.toULongOrNull()
    if (chain == null || n == null || gas == null) {
      throw VaultException(VaultErrorCode.INVALID_REQUEST, "chainId / nonce / gasLimit must be u64 decimal strings", "Transaction")
    }
    return EvmTransactionRequest(chain, n, gas, maxFeePerGas, maxPriorityFeePerGas, to, value, decodeHex(data))
  }

  private fun decodeHex(text: String): ByteArray {
    val body = text.removePrefix("0x").removePrefix("0X")
    if (body.length % 2 != 0) throw VaultException(VaultErrorCode.INVALID_REQUEST, "data must be even-length hex", "Transaction")
    return ByteArray(body.length / 2) { i ->
      val hi = KeyVaultService.asciiHexDigit(body[2 * i].code)
      val lo = KeyVaultService.asciiHexDigit(body[2 * i + 1].code)
      if (hi < 0 || lo < 0) throw VaultException(VaultErrorCode.INVALID_REQUEST, "data must be hex", "Transaction")
      ((hi shl 4) or lo).toByte()
    }
  }
}
