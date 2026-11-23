import ExpoModulesCore

// Expo Module 门面（JS 名 `SiglaKeyVault`）：只做 JS ↔ KeyVaultService 的类型搬运与错误映射。
// 返回 JS 的只有地址、签名、布尔与句柄；没有任何把助记词 / 私钥交给 JS 的函数（ADR-0177 决策 1）。
// AsyncFunction 跑在 expo-modules-core 的后台队列：Keychain 读确认档条目会阻塞到用户完成认证，不占主线程。
// 一律 Promise 形态 + `settle` 直接 reject VaultException：若让闭包 throw，expo 会包一层 FunctionCallException，
// 且 JS 只收到包装层那句（实测 cause 链不进 JS），码表的 detail 就丢了。
public class SiglaKeyVaultModule: Module {
  private let vault = KeyVaultService()

  public func definition() -> ModuleDefinition {
    Name("SiglaKeyVault")

    AsyncFunction("getDeviceSecurity") { () -> [String: Any] in
      let status = self.vault.deviceSecurity()
      return [
        "passcodeSet": status.passcodeSet,
        "securityLevel": status.securityLevel,
        "biometry": status.biometry,
      ]
    }

    AsyncFunction("createMnemonicWallet") { (wordCount: Int, promise: Promise) in
      Self.settle(promise) { Self.encode(try self.vault.createMnemonicWallet(wordCount: wordCount)) }
    }

    AsyncFunction("importMnemonic") { (inputHandle: String, promise: Promise) in
      Self.settle(promise) { Self.encode(try self.vault.importMnemonic(handle: inputHandle)) }
    }

    AsyncFunction("importPrivateKey") { (inputHandle: String, promise: Promise) in
      Self.settle(promise) { Self.encode(try self.vault.importPrivateKey(handle: inputHandle)) }
    }

    AsyncFunction("deriveAccount") { (vaultId: String, index: Int, reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.deriveAccount(vaultId: vaultId, index: index, reason: reason) }
    }

    // 建号即登录（SIG-232，ADR-0362）：一次建号确认面 + 一次 user presence 完成派生 / 确认，并为这个新地址暂存登录预授权；
    // 壳随后取挑战，`signInWithPreauthorization` 凭它签 SIWE，不再弹确认面。
    AsyncFunction("deriveAccountWithSignIn") { (vaultId: String, index: Int, promise: Promise) in
      Self.settle(promise) { () -> [String: Any] in
        let derived = try self.vault.deriveAccountWithSignIn(vaultId: vaultId, index: index)
        return ["address": derived.address, "signInAuthorized": derived.signInAuthorized]
      }
    }

    AsyncFunction("confirmNewAccountSignIn") { (address: String, promise: Promise) in
      Self.settle(promise) { try self.vault.confirmNewAccountSignIn(address: address) }
    }

    AsyncFunction("signInWithPreauthorization") {
      (address: String, message: String, requestId: String, promise: Promise) in
      Self.settle(promise) {
        try self.vault.signInWithPreauthorization(
          address: address, step: try BatchStepInput.loginStep(message: message, requestId: requestId))
      }
    }

    AsyncFunction("discardLoginPreauthorization") { () in
      self.vault.discardLoginPreauthorization()
    }

    AsyncFunction("createSilentKey") { (promise: Promise) in
      Self.settle(promise) { try self.vault.createSilentKey() }
    }

    // 静默档 agent 单签。确认档 key 在这里一律拒（`ConfirmationRequired`），只能走 `confirmAndSign`。
    AsyncFunction("signTypedData") { (address: String, typedDataJson: String, promise: Promise) in
      Self.settle(promise) { try self.vault.signTypedData(address: address, typedDataJson: typedDataJson) }
    }

    // 确认档唯一签名入口（SIGLA-1502）：收地址 + 整批 payload。签名内容全部来自 Rust preview × 编译期文案；唯一的展示
    // 入参是配对登录的非签名上下文（ADR-0208 §3，可空），原生只在 Rust 判定为配对登录的批上渲染并标注来源。
    // 返回与 `steps` 同序的签名 / 已签交易。
    AsyncFunction("confirmAndSign") {
      (address: String, steps: [BatchStepInput], pairing: PairingContextInput?, promise: Promise) in
      Self.settle(promise) {
        try self.vault.confirmAndSign(
          address: address, steps: try steps.map { try $0.toStep() }, pairingContext: pairing?.toContext()
        ).map(Self.encode)
      }
    }

    AsyncFunction("confirmUserPresence") { (reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.confirmUserPresence(reason: reason) }
    }

    AsyncFunction("beginBackupSession") { (vaultId: String, reason: String, promise: Promise) in
      Self.settle(promise) {
        let session = try self.vault.beginBackupSession(vaultId: vaultId, reason: reason)
        return ["sessionId": session.sessionId, "wordCount": session.wordCount]
      }
    }

    AsyncFunction("beginKeyExportSession") { (address: String, reason: String, promise: Promise) in
      Self.settle(promise) {
        let session = try self.vault.beginKeyExportSession(address: address, reason: reason)
        return ["sessionId": session.sessionId, "wordCount": session.wordCount]
      }
    }

    AsyncFunction("endBackupSession") { (sessionId: String) in
      self.vault.endBackupSession(sessionId: sessionId)
    }

    // 导出私钥的复制（ADR-0213）：原生凭会话 id 取私钥写剪贴板（本机、60 秒过期），私钥不过桥；助记词会话拒。
    AsyncFunction("copyKeyExportSession") { (sessionId: String, promise: Promise) in
      Self.settle(promise) { try SecretClipboard.copyPrivateKey(sessionId: sessionId) }
    }.runOnQueue(.main)

    // 手抄备份的两个原生 view（SIGLA-1483）：凭会话 id 取词、自己渲染，截屏 / 录屏只得到空白，无复制入口。
    View(MnemonicDisplayView.self) {
      Events("onSessionError")
      Prop("sessionId") { (view: MnemonicDisplayView, sessionId: String) in view.sessionId = sessionId }
      Prop("textColor") { (view: MnemonicDisplayView, color: UIColor) in view.textColor = color }
      Prop("mutedColor") { (view: MnemonicDisplayView, color: UIColor) in view.mutedColor = color }
      Prop("surfaceColor") { (view: MnemonicDisplayView, color: UIColor) in view.surfaceColor = color }
    }

    // 导出私钥的单块展示（ADR-0213）：凭会话 id 取 `0x…`、截屏防护容器内渲染、不可选中。
    View(PrivateKeyDisplayView.self) {
      Events("onSessionError")
      Prop("sessionId") { (view: PrivateKeyDisplayView, sessionId: String) in view.sessionId = sessionId }
      Prop("textColor") { (view: PrivateKeyDisplayView, color: UIColor) in view.textColor = color }
    }

    View(MnemonicVerifyView.self) {
      Events("onResult", "onSessionError")
      Prop("sessionId") { (view: MnemonicVerifyView, sessionId: String) in view.sessionId = sessionId }
      Prop("positions") { (view: MnemonicVerifyView, positions: [Int]) in view.positions = positions }
      Prop("prompts") { (view: MnemonicVerifyView, prompts: [String]) in view.prompts = prompts }
      Prop("textColor") { (view: MnemonicVerifyView, color: UIColor) in view.textColor = color }
      Prop("mutedColor") { (view: MnemonicVerifyView, color: UIColor) in view.mutedColor = color }
      Prop("surfaceColor") { (view: MnemonicVerifyView, color: UIColor) in view.surfaceColor = color }
      Prop("accentColor") { (view: MnemonicVerifyView, color: UIColor) in view.accentColor = color }
      Prop("accentTextColor") { (view: MnemonicVerifyView, color: UIColor) in view.accentTextColor = color }
    }

    // 导入助记词 / 私钥的原生输入 view（SIGLA-1485）：JS 只收两个布尔，提交时 `stage` 换一次性句柄。
    View(SecretInputView.self) {
      Events("onInputState")
      Prop("kind") { (view: SecretInputView, kind: String) in
        view.kind = SecretInputStore.Kind(rawValue: kind) ?? .mnemonic
      }
      Prop("placeholder") { (view: SecretInputView, text: String) in view.placeholder = text }
      Prop("textColor") { (view: SecretInputView, color: UIColor) in view.textColor = color }
      Prop("placeholderColor") { (view: SecretInputView, color: UIColor) in view.placeholderColor = color }
      Prop("surfaceColor") { (view: SecretInputView, color: UIColor) in view.surfaceColor = color }
      Prop("revealLabel") { (view: SecretInputView, text: String) in view.revealLabel = text }
      Prop("concealLabel") { (view: SecretInputView, text: String) in view.concealLabel = text }
      AsyncFunction("stage") { (view: SecretInputView, promise: Promise) in
        Self.settle(promise) { try view.stage() }
      }.runOnQueue(.main)
      AsyncFunction("clear") { (view: SecretInputView) in
        view.reset()
      }.runOnQueue(.main)
    }

    // 云备份（ADR-0183）：密钥生成 / 封装 / 打开 / 搬运都在原生——JS 只传密码句柄与非秘密元数据（账户名、隐藏），
    // 收清单头部、地址与恢复出的元数据。没有任何把秘密或备份密钥交给 JS 的出口。
    AsyncFunction("cloudBackupAvailability") { () -> [String: Any] in
      let availability = self.vault.cloudBackupAvailability()
      if let provider = availability.provider { return ["available": true, "provider": provider] }
      return ["available": false, "reason": availability.reason ?? "Unsupported"]
    }

    // `interactive` 只对 Android 有意义（Drive 授权面）；iOS 没有授权概念，收下即忽略——两端同一签名
    AsyncFunction("listCloudBackups") { (_ interactive: Bool, promise: Promise) in
      Self.settle(promise) {
        let listing = try self.vault.listCloudBackups()
        return [
          "provider": listing.provider, "keyFile": listing.hasKeyFile,
          "entries": listing.entries.map(Self.encode),
        ]
      }
    }

    AsyncFunction("enableCloudBackup") {
      (passwordHandle: String, wallets: [BackupWalletInput], reason: String, promise: Promise) in
      Self.settle(promise) {
        let joined = try self.vault.enableCloudBackup(
          passwordHandle: passwordHandle, wallets: try wallets.map { try $0.toMetadata() }, reason: reason)
        return ["joined": joined]
      }
    }

    AsyncFunction("backUpWalletToCloud") { (wallet: BackupWalletInput, reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.backUpWallet(metadata: try wallet.toMetadata(), reason: reason) }
    }

    // 静默入备份（ADR-0183 决策 3 / 4）：排非秘密条目（元数据）+ 上传整个队列。都不读秘密、不弹认证。
    AsyncFunction("queueCloudBackupEntries") {
      (wallets: [BackupWalletInput], promise: Promise) in
      Self.settle(promise) {
        try self.vault.queueCloudBackupEntries(wallets: try wallets.map { try $0.toMetadata() })
      }
    }

    AsyncFunction("flushCloudBackupQueue") { (promise: Promise) in
      Self.settle(promise) {
        let flushed = self.vault.flushCloudBackupQueue()
        return ["uploaded": flushed.uploaded.map(Self.encode), "pending": flushed.pending.map(Self.encode)]
      }
    }

    AsyncFunction("restoreCloudBackups") { (passwordHandle: String, promise: Promise) in
      Self.settle(promise) {
        let restored = try self.vault.restoreCloudBackups(passwordHandle: passwordHandle)
        return [
          "wallets": restored.wallets.map(Self.encode),
          "rejectedEntries": restored.rejectedEntries,
        ]
      }
    }

    AsyncFunction("deleteCloudBackup") { (vaultId: String, _ interactive: Bool, promise: Promise) in
      Self.settle(promise) { try self.vault.deleteCloudBackup(vaultId: vaultId) }
    }

    AsyncFunction("disableCloudBackup") { (promise: Promise) in
      Self.settle(promise) { try self.vault.disableCloudBackup() }
    }

    // 备份密码（ADR-0183 决策 5）：验证 / 修改不读秘密、不弹认证；重置一次 user presence 重封本机全部条目。
    AsyncFunction("verifyBackupPassword") { (passwordHandle: String, promise: Promise) in
      Self.settle(promise) { try self.vault.verifyBackupPassword(passwordHandle: passwordHandle) }
    }

    AsyncFunction("changeBackupPassword") { (currentHandle: String, nextHandle: String, promise: Promise) in
      Self.settle(promise) {
        try self.vault.changeBackupPassword(currentHandle: currentHandle, nextHandle: nextHandle)
      }
    }

    AsyncFunction("resetBackupPassword") {
      (passwordHandle: String, wallets: [BackupWalletInput], reason: String, promise: Promise) in
      Self.settle(promise) {
        let reset = try self.vault.resetBackupPassword(
          passwordHandle: passwordHandle, wallets: try wallets.map { try $0.toMetadata() }, reason: reason)
        return ["removedEntries": reset.removed, "leftoverEntries": reset.leftover]
      }
    }

    AsyncFunction("discardSecretInput") { (handle: String) in
      self.vault.discardSecretInput(handle)
    }

    View(PasswordInputView.self) {
      Events("onPasswordState")
      Prop("mode") { (view: PasswordInputView, mode: String) in
        view.mode = PasswordInputView.Mode(rawValue: mode) ?? .enter
      }
      Prop("placeholder") { (view: PasswordInputView, text: String) in view.placeholder = text }
      Prop("confirmPlaceholder") { (view: PasswordInputView, text: String) in view.confirmPlaceholder = text }
      Prop("textColor") { (view: PasswordInputView, color: UIColor) in view.textColor = color }
      Prop("placeholderColor") { (view: PasswordInputView, color: UIColor) in view.placeholderColor = color }
      Prop("surfaceColor") { (view: PasswordInputView, color: UIColor) in view.surfaceColor = color }
      AsyncFunction("stage") { (view: PasswordInputView, promise: Promise) in
        Self.settle(promise) { try view.stage() }
      }.runOnQueue(.main)
      AsyncFunction("clear") { (view: PasswordInputView) in
        view.reset()
      }.runOnQueue(.main)
    }

    AsyncFunction("listEntries") { (promise: Promise) in
      Self.settle(promise) { try self.vault.listEntries().map { ["kind": $0.kind.rawValue, "id": $0.id] } }
    }

    AsyncFunction("hasSilentKey") { (address: String, promise: Promise) in
      Self.settle(promise) { try self.vault.hasSilentKey(address) }
    }

    AsyncFunction("deleteKey") { (address: String, reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.deleteKey(address: address, reason: reason) }
    }

    AsyncFunction("deleteSeed") { (vaultId: String, reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.deleteSeed(vaultId: vaultId, reason: reason) }
    }

    AsyncFunction("destroyAll") { (reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.destroyAll(reason: reason) }
    }

    AsyncFunction("destroyWallet") { (vaultId: String, addresses: [String], reason: String, promise: Promise) in
      Self.settle(promise) { try self.vault.destroyWallet(vaultId: vaultId, addresses: addresses, reason: reason) }
    }

    // 只在 Debug 包注册：Release 包里 JS 拿到的是 undefined，测试向量注入口物理不存在。
    #if DEBUG
      AsyncFunction("debugStageSecretInput") { (kind: String, secret: String) -> String in
        guard let inputKind = SecretInputStore.Kind(rawValue: kind) else {
          throw VaultException(.invalidRequest, "unknown secret input kind", detail: "InputKind")
        }
        return self.vault.stageSecretInput(kind: inputKind, secret: secret)
      }
    #endif
  }

  private static func settle(_ promise: Promise, _ body: () throws -> Any?) {
    do {
      promise.resolve(try body())
    } catch {
      promise.reject(VaultException.wrap(error))
    }
  }

  private static func encode(_ info: BackupEntryInfo) -> [String: Any] {
    // 毫秒时间戳 < 2^53，Double 过桥无损
    ["vaultId": info.vaultId, "kind": encode(info.kind), "sealedAt": Double(info.sealedAtMs)]
  }

  static func encode(_ kind: BackupEntryKind) -> String {
    switch kind {
    case .seed: return "seed"
    case .importedKey: return "importedKey"
    case .walletMetadata: return "walletMetadata"
    }
  }

  private static func encode(_ entry: QueuedCloudEntry) -> [String: Any] {
    ["vaultId": entry.vaultId, "kind": entry.kind, "removal": entry.removal]
  }

  private static func encode(_ restored: CloudRestoredWallet) -> [String: Any] {
    var encoded: [String: Any] = [
      "vaultId": restored.wallet.vaultId,
      "kind": encode(restored.kind),
      "alreadyExisted": restored.wallet.alreadyExisted,
      "accounts": restored.accounts.map { account -> [String: Any] in
        var row: [String: Any] = ["index": account.index, "address": account.address, "hidden": account.hidden]
        if let name = account.name { row["name"] = name }
        return row
      },
    ]
    if let walletName = restored.walletName { encoded["walletName"] = walletName }
    return encoded
  }

  private static func encode(_ kind: BackupKind) -> String {
    switch kind {
    case .seed: return "seed"
    case .importedKey: return "importedKey"
    }
  }

  private static func encode(_ signature: StepSignature) -> [String: Any] {
    switch signature {
    case let .typedData(signature):
      return ["kind": "typedData", "signature": KeyVaultService.hex(signature)]
    case let .evmTransaction(transaction):
      return [
        "kind": "evmTransaction", "rawTransaction": KeyVaultService.hex(transaction.rawTransaction),
        "hash": transaction.hash,
      ]
    case let .personalMessage(signature):
      return ["kind": "personalMessage", "signature": KeyVaultService.hex(signature)]
    }
  }

  private static func encode(_ result: WalletImport) -> [String: Any] {
    [
      "vaultId": result.vaultId, "address": result.address, "alreadyExisted": result.alreadyExisted,
      "backupQueued": result.backupQueued,
    ]
  }
}

/// 云备份元数据里的一个账户（非秘密：派生索引、账户名、隐藏状态）。
struct BackupAccountInput: Record {
  @Field var index: Int = 0
  @Field var name: String?
  @Field var hidden: Bool = false
}

/// 一个本地钱包的云备份元数据（与 Rust `BackupWalletMetadata` 一一对应）。秘密不在这里：原生按 `vaultId` 自己读金库。
struct BackupWalletInput: Record {
  @Field var vaultId: String = ""
  @Field var kind: String = ""
  @Field var walletName: String?
  @Field var accounts: [BackupAccountInput] = []

  func toMetadata() throws -> BackupWalletMetadata {
    let backupKind: BackupKind
    switch kind {
    case "seed": backupKind = .seed
    case "importedKey": backupKind = .importedKey
    default: throw VaultException(.invalidRequest, "unknown wallet kind", detail: "WalletKind")
    }
    return BackupWalletMetadata(
      vaultId: vaultId, kind: backupKind, walletName: walletName,
      accounts: try accounts.map { account in
        guard let index = UInt32(exactly: account.index) else {
          throw VaultException(.invalidRequest, "invalid derivation index", detail: "DerivationIndex")
        }
        return BackupAccount(index: index, name: account.name, hidden: account.hidden)
      })
  }
}

/// 配对登录的非签名上下文（ADR-0208 §3）：server `scan` 报来的电脑信息与顶替对象 + 本机账户名。全部可缺；原生面标注
/// 来源、不与签名字段混排，Rust 不为其背书。顶替对象的 agent 名由原生与签名内容核对。
struct PairingContextInput: Record {
  @Field var computer: String?
  @Field var city: String?
  @Field var sameNetwork: Bool?
  @Field var accountName: String?
  @Field var replacedComputer: String?
  @Field var replacedAgentName: String?

  func toContext() -> PairingContext {
    PairingContext(
      computer: computer, city: city, sameNetwork: sameNetwork, accountName: accountName,
      replacedComputer: replacedComputer, replacedAgentName: replacedAgentName)
  }
}

/// 原子批签的一步（与 Rust `BatchStep` 一一对应）：`kind` 选定一种 payload，必须恰好带那一种、其余为空。
/// 只有 payload 字段——JS 多塞的任何键（如展示文案）被 Record 解码直接丢弃，没有渲染入口。
struct BatchStepInput: Record {
  @Field var kind: String = ""
  @Field var typedDataJson: String?
  @Field var transaction: EvmTransactionInput?
  @Field var intent: CctpDepositIntentInput?
  /// Sigla 用户登录 SIWE 原文 + 将要兑换的挑战 ID（SIGLA-1630）。构建环境不是入参：原生从 `Info.plist` 读。
  @Field var message: String?
  @Field var requestId: String?
  /// Sigla Bot 委托授权（SIGLA-1828）：服务端签发的 `BotAgentAuthorization` 请求原文 + attestation 签名，与 `typedDataJson`
  /// （`approveAgent`）同步交给 Rust 验签。
  @Field var authorizationJson: String?
  @Field var attestation: String?

  func toStep() throws -> BatchStep {
    let noBot = authorizationJson == nil && attestation == nil
    switch (kind, typedDataJson, transaction, intent, message, requestId) {
    case let ("typedData", json?, nil, nil, nil, nil) where noBot:
      return .typedData(typedDataJson: json)
    case let ("botAgentApproval", json?, nil, nil, nil, nil):
      if let authorizationJson, let attestation {
        return .botAgentApproval(typedDataJson: json, authorizationJson: authorizationJson, attestation: attestation)
      }
    case let ("evmTransaction", nil, transaction?, nil, nil, nil) where noBot:
      return .evmTransaction(transaction: try transaction.toRequest())
    case let ("cctpDepositIntent", nil, nil, intent?, nil, nil) where noBot:
      return .cctpDepositIntent(intent: try intent.toIntent())
    case let ("siweLogin", nil, nil, nil, message?, requestId?) where noBot:
      return .siweLogin(message: message, requestId: requestId, environment: try Self.loginEnvironment())
    default:
      break
    }
    throw VaultException(.invalidRequest, "batch step must carry exactly its kind's payload", detail: "BatchStep")
  }

  /// 登录步骤（建号登录预授权路径，SIG-232）：与 `siweLogin` 同一套构建环境读取。
  static func loginStep(message: String, requestId: String) throws -> BatchStep {
    .siweLogin(message: message, requestId: requestId, environment: try loginEnvironment())
  }

  /// 构建环境：config plugin 按构建期 `EXPO_PUBLIC_HL_NETWORK` 写进 `Info.plist` 的 `SiglaUserAuthEnvironment`。
  /// 缺失 / 非法 ⇒ 拒（失败关闭：不猜环境）。JS 改不了 bundle 里的 Info.plist。
  private static func loginEnvironment() throws -> LoginEnvironment {
    switch Bundle.main.object(forInfoDictionaryKey: "SiglaUserAuthEnvironment") as? String {
    case "testnet": return .testnet
    case "mainnet": return .mainnet
    default:
      throw VaultException(.policyRejected, "user login environment is not configured", detail: "LoginNotAllowed")
    }
  }
}

/// CCTP 入金意图（SIGLA-1500）：数量一律十进制字符串。授权 nonce / 有效期 / calldata 由 Rust 生成，这里没有对应字段。
struct CctpDepositIntentInput: Record {
  @Field var chainId: String = ""
  @Field var amount: String = ""
  @Field var maxFee: String = ""
  @Field var nonce: String = ""
  @Field var gasLimit: String = ""
  @Field var maxFeePerGas: String = ""
  @Field var maxPriorityFeePerGas: String = ""

  func toIntent() throws -> CctpDepositIntent {
    guard let chainId = UInt64(chainId), let nonce = UInt64(nonce), let gasLimit = UInt64(gasLimit) else {
      throw VaultException(.invalidRequest, "chainId / nonce / gasLimit must be u64 decimal strings", detail: "Intent")
    }
    return CctpDepositIntent(
      chainId: chainId, amount: amount, maxFee: maxFee, nonce: nonce, gasLimit: gasLimit,
      maxFeePerGas: maxFeePerGas, maxPriorityFeePerGas: maxPriorityFeePerGas)
  }
}

/// JS 传入的 EIP-1559 交易：数量一律十进制字符串（u64 / u256 都不经 JS number），data 为 0x hex。
struct EvmTransactionInput: Record {
  @Field var chainId: String = ""
  @Field var nonce: String = ""
  @Field var gasLimit: String = ""
  @Field var maxFeePerGas: String = ""
  @Field var maxPriorityFeePerGas: String = ""
  @Field var to: String = ""
  @Field var value: String = ""
  @Field var data: String = "0x"

  func toRequest() throws -> EvmTransactionRequest {
    guard let chainId = UInt64(chainId), let nonce = UInt64(nonce), let gasLimit = UInt64(gasLimit) else {
      throw VaultException(.invalidRequest, "chainId / nonce / gasLimit must be u64 decimal strings", detail: "Transaction")
    }
    return EvmTransactionRequest(
      chainId: chainId, nonce: nonce, gasLimit: gasLimit, maxFeePerGas: maxFeePerGas,
      maxPriorityFeePerGas: maxPriorityFeePerGas, to: to, value: value, data: try Self.decodeHex(data))
  }

  private static func decodeHex(_ text: String) throws -> Data {
    var body = Substring(text)
    if body.hasPrefix("0x") || body.hasPrefix("0X") { body = body.dropFirst(2) }
    guard body.count % 2 == 0 else {
      throw VaultException(.invalidRequest, "data must be even-length hex", detail: "Transaction")
    }
    var out = Data(capacity: body.count / 2)
    var index = body.startIndex
    while index < body.endIndex {
      let next = body.index(index, offsetBy: 2)
      guard let byte = UInt8(body[index..<next], radix: 16) else {
        throw VaultException(.invalidRequest, "data must be hex", detail: "Transaction")
      }
      out.append(byte)
      index = next
    }
    return out
  }
}
