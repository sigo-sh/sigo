import Foundation
import LocalAuthentication

// 金库编排（iOS）：Keychain 条目 × Rust 核心。与 Android 的 KeyVaultService.kt 逐方法同形。
// 秘密材料（熵 / key blob / 私钥）只在本类方法栈里出现，返回 JS 的只有地址、签名与布尔。
struct WalletImport {
  let vaultId: String
  let address: String
  let alreadyExisted: Bool
  /// 开关开着、秘密是这次新落金库的：已当场封进待上传队列（ADR-0183 决策 3）。
  var backupQueued = false
}

/// 待上传队列里的一个云文件操作（上报 JS）：条目的 `vaultId`、种类、是不是删除。
struct QueuedCloudEntry {
  let vaultId: String
  let kind: String
  let removal: Bool
}

/// 云端清单（ADR-0183）：有没有密钥文件 + 各条目的明文头。
struct CloudListing {
  let provider: String
  let hasKeyFile: Bool
  let entries: [BackupEntryInfo]
}

struct CloudRestoredAccount {
  let index: Int
  let address: String
  let name: String?
  let hidden: Bool
}

/// 恢复出的一个本地钱包：落进金库的钱包 + 按元数据重新派生出的账户（含 index 0，带备份里的账户名与隐藏状态）。
struct CloudRestoredWallet {
  let wallet: WalletImport
  let kind: BackupKind
  let walletName: String?
  let accounts: [CloudRestoredAccount]
}

struct CloudRestoreAll {
  let wallets: [CloudRestoredWallet]
  /// 验签 / 解封没过的条目数（伪造或被篡改），已跳过。
  let rejectedEntries: Int
}

final class KeyVaultService: @unchecked Sendable {
  private let store = KeychainStore()
  private let inputs = SecretInputStore.shared

  // ───────── 设备 ─────────

  func deviceSecurity() -> DeviceSecurity.Status {
    DeviceSecurity.status()
  }

  // ───────── 创建 / 导入 / 派生 ─────────

  func createMnemonicWallet(wordCount: Int) throws -> WalletImport {
    try DeviceSecurity.requireSecureDevice()
    guard let count = UInt8(exactly: wordCount) else {
      throw VaultException(.invalidRequest, "unsupported word count", detail: "WordCount")
    }
    var entropy = try generateMnemonicEntropy(wordCount: count)
    defer { entropy.wipe() }
    let persisted = try persistSeed(entropy)
    var wallet = persisted.wallet
    if !wallet.alreadyExisted {
      wallet.backupQueued = queueNewSecret(.seed(entropy: Data(entropy)), vaultId: wallet.vaultId)
    }
    // 只有这次真新写入金库的 master 可换预授权（seed 新但 index-0 先前已由私钥导入 ⇒ 不是新号）
    if persisted.masterInserted { LoginPreauthorizationStore.shared.markFresh(wallet.address) }
    return wallet
  }

  func importMnemonic(handle: String) throws -> WalletImport {
    try DeviceSecurity.requireSecureDevice()
    var phrase = try inputs.take(handle, kind: .mnemonic)
    defer { phrase.wipe() }
    // UniFFI 的 String 入参无法在 Swift 侧清零；Rust 侧进门即包 Zeroizing
    var entropy = try mnemonicEntropyFromPhrase(phrase: String(decoding: phrase, as: UTF8.self))
    defer { entropy.wipe() }
    let persisted = try persistSeed(entropy)
    var wallet = persisted.wallet
    if !wallet.alreadyExisted {
      wallet.backupQueued = queueNewSecret(.seed(entropy: Data(entropy)), vaultId: wallet.vaultId)
    }
    // 只有这次真新写入金库的 master 可换预授权（seed 新但 index-0 先前已由私钥导入 ⇒ 不是新号）
    if persisted.masterInserted { LoginPreauthorizationStore.shared.markFresh(wallet.address) }
    return wallet
  }

  func importPrivateKey(handle: String) throws -> WalletImport {
    try DeviceSecurity.requireSecureDevice()
    var input = try inputs.take(handle, kind: .privateKey)
    defer { input.wipe() }
    var privateKey = try Self.decodePrivateKeyHex(input)
    defer { privateKey.wipe() }
    var material = try importMasterKey(privateKey: privateKey)
    defer { material.keyBlob.wipe() }
    let inserted = try store.insert(.master, id: material.address, data: material.keyBlob)
    var wallet = WalletImport(vaultId: material.address, address: material.address, alreadyExisted: !inserted)
    if inserted {
      wallet.backupQueued = queueNewSecret(.importedKey(privateKey: Data(privateKey)), vaultId: wallet.vaultId)
      LoginPreauthorizationStore.shared.markFresh(wallet.address)
    }
    return wallet
  }

  /// 派生 `m/44'/60'/0'/0/{index}`：读 seed 要过 user presence；派生出的 key 单独落盘，日常签名不再碰 seed。
  func deriveAccount(vaultId: String, index: Int, reason: String) throws -> String {
    try DeviceSecurity.requireSecureDevice()
    guard let derivationIndex = UInt32(exactly: index) else {
      throw VaultException(.invalidRequest, "invalid derivation index", detail: "DerivationIndex")
    }
    guard try store.contains(.seed, id: vaultId) else {
      throw VaultException(.keyNotFound, "vault seed not found")
    }
    var entropy = try store.read(.seed, id: vaultId, reason: reason)
    defer { entropy.wipe() }
    var material = try deriveMasterKey(entropy: entropy, index: derivationIndex)
    defer { material.keyBlob.wipe() }
    _ = try store.insert(.master, id: material.address, data: material.keyBlob)
    return material.address
  }

  // ───────── 建号即登录：登录预授权（SIG-232，ADR-0362 §2–§3） ─────────

  /// 派生入口：一次建号确认面（意图「添加账户并登录 Sigla」，一次 user presence）→ 用这同一个已认证 context 读 seed、派生、
  /// 落盘——原先派生单独弹的系统认证并入这次确认 → 为这个**新**地址签发登录预授权并连同 context 暂存。
  /// 派生出的地址本就在金库里（重复派生）⇒ 不是新号，不签发预授权（`signInAuthorized: false`），账户照常返回。
  func deriveAccountWithSignIn(vaultId: String, index: Int) throws -> (address: String, signInAuthorized: Bool) {
    try DeviceSecurity.requireSecureDevice()
    guard let derivationIndex = UInt32(exactly: index) else {
      throw VaultException(.invalidRequest, "invalid derivation index", detail: "DerivationIndex")
    }
    guard try store.contains(.seed, id: vaultId) else {
      throw VaultException(.keyNotFound, "vault seed not found")
    }
    let context = try SigningConfirmationWindow.confirm(try accountCreationContent())
    do {
      var entropy = try store.read(.seed, id: vaultId, reason: nil, authenticated: context)
      defer { entropy.wipe() }
      var material = try deriveMasterKey(entropy: entropy, index: derivationIndex)
      defer { material.keyBlob.wipe() }
      guard try store.insert(.master, id: material.address, data: material.keyBlob) else {
        context.invalidate()
        return (material.address, false)
      }
      // key 已落金库：此后签发失败只降级成「无预授权」（账户照常建成、Chats 门兜底），不让整个派生报错留孤儿 key
      do {
        try holdLoginPreauthorization(for: material.address, context: context)
      } catch {
        context.invalidate()
        return (material.address, false)
      }
      return (material.address, true)
    } catch {
      context.invalidate()
      throw error
    }
  }

  /// 新建助记词 / 导入入口的末步：只认这次进程里刚新落金库、还没换过预授权的那一个 master 地址（一次性）。
  /// 建号确认面 + 一次 user presence ⇒ 签发预授权并连同 context 暂存。不在名单里 ⇒ `PolicyRejected` / `NotNewAccount`，不亮确认面。
  func confirmNewAccountSignIn(address: String) throws {
    guard LoginPreauthorizationStore.shared.takeFresh(address) else {
      throw VaultException(.policyRejected, "not a newly added account", detail: "NotNewAccount")
    }
    guard try resolveKey(address) == .master else {
      throw VaultException(.policyRejected, "sign-in is for confirmed-tier keys", detail: "TierMismatch")
    }
    let context = try SigningConfirmationWindow.confirm(try accountCreationContent())
    do {
      try holdLoginPreauthorization(for: address, context: context)
    } catch {
      context.invalidate()
      throw error
    }
  }

  /// 为刚确认的新地址签发 Rust 预授权，连同确认面认证过的 context 暂存（失败时 context 由调用方作废）。
  private func holdLoginPreauthorization(for address: String, context: LAContext) throws {
    LoginPreauthorizationStore.shared.put(try issueLoginPreauthorization(signerAddress: address), context: context)
  }

  /// 凭暂存的预授权 + 同一个已认证 context 签 Sigla 登录（不弹确认面、不弹认证）。预授权取出即离开暂存、用后 context 作废；
  /// 地址与预授权不符先在这里拒（不碰别的账户的 key），原文 / 时效 / key 由 Rust 逐项核对，任一不符预授权一并作废。
  /// 没有预授权（未签发 / 已用 / 已过期 / 已放弃）⇒ `PolicyRejected` / `NoLoginPreauthorization`。
  func signInWithPreauthorization(address: String, step: BatchStep) throws -> String {
    guard let (preauthorization, context) = LoginPreauthorizationStore.shared.take() else {
      throw VaultException(.policyRejected, "no login preauthorization", detail: "NoLoginPreauthorization")
    }
    defer {
      preauthorization.revoke()
      context.invalidate()
    }
    guard preauthorization.signerAddress().lowercased() == address.lowercased() else {
      throw VaultException.from(core: .SignerMismatch)
    }
    // 按预授权钉住的地址读 key，不按 JS 递入的地址
    var blob = try store.read(.master, id: preauthorization.signerAddress(), reason: nil, authenticated: context)
    defer { blob.wipe() }
    let signatures = try signPreauthorizedLogin(preauthorization: preauthorization, steps: [step], keyBlob: blob)
    guard signatures.count == 1, case .personalMessage(let signature) = signatures[0] else {
      throw VaultException(.internalError, "preauthorized login returned a non-login signature", detail: "Signature")
    }
    return Self.hex(signature)
  }

  /// 放弃暂存的登录预授权（壳降级 / 取消时调）。没有不算错。
  func discardLoginPreauthorization() {
    LoginPreauthorizationStore.shared.discard()
  }

  private func accountCreationContent() throws -> ConfirmationContent {
    do {
      return try ConfirmationContentBuilder.accountCreation(
        summary: IntentSummary(accountCreationSummary()),
        strings: .forLocale(Locale.preferredLanguages.first ?? "en-US"))
    } catch let error as ConfirmationContentError {
      throw VaultException(.internalError, "no native text for \(error.missing)", detail: "ConfirmationContent")
    }
  }

  func createSilentKey() throws -> String {
    try DeviceSecurity.requireSecureDevice()
    var material = generateSilentKey()
    defer { material.keyBlob.wipe() }
    _ = try store.insert(.silent, id: material.address, data: material.keyBlob)
    return material.address
  }

  // ───────── 签名 ─────────

  /// 静默档单签（agent 代签交易 action）：不弹认证、无确认面。确认档 key 一律拒——确认档只走 `confirmAndSign`
  /// （原生确认面 + 原子批签，SIGLA-1502），这里没有绕过确认面的路径。
  func signTypedData(address: String, typedDataJson: String) throws -> String {
    try requireSilentKey(address)
    var blob = try store.read(.silent, id: address, reason: nil)
    defer { blob.wipe() }
    let signature = try SiglaKeyVault.signTypedData(keyBlob: blob, typedDataJson: typedDataJson)
    return Self.hex(signature)
  }

  // ───────── 确认档：原生确认面 + 原子批签（SIGLA-1502） ─────────

  /// 整批过 Rust 策略（任一步拒 ⇒ 不亮确认面、直接抛 `PolicyRejected`）→ 原生整屏确认面渲染每步 Rust preview →
  /// 用户确认 ⇒ 确认面上发起一次 user presence → 用这个已认证 context 读 key → Rust 签 prepare 定下的内容 → 整批交回。
  /// 取消 ⇒ `ERR_VAULT_USER_CANCELED`；确认面呈现不了 ⇒ 抛错（失败关闭，无回落）。JS 只交 payload；唯一的展示入参是
  /// 配对登录的非签名上下文（ADR-0208 §3），只在 Rust 判定为配对登录的批上渲染、标注来源，其余批带上就拒。
  func confirmAndSign(address: String, steps: [BatchStep], pairingContext: PairingContext?) throws -> [StepSignature] {
    guard try resolveKey(address) == .master else {
      throw VaultException(.policyRejected, "confirmation is for confirmed-tier keys", detail: "TierMismatch")
    }
    let prepared = try prepareBatch(signerAddress: address, role: .master, steps: steps)
    let content: ConfirmationContent
    do {
      content = try ConfirmationContentBuilder.build(
        previews: prepared.steps().map { ConfirmationPreview($0.preview) },
        strings: .forLocale(Locale.preferredLanguages.first ?? "en-US"),
        // 查询失败按「外部 agent」展示：宁可多一道红色警示
        isLocalAgent: { [store] agent in (try? store.contains(.silent, id: agent)) ?? false },
        pairingContext: pairingContext)
    } catch let error as ConfirmationContentError {
      throw VaultException(
        .internalError, "no native text for \(error.missing)", detail: "ConfirmationContent")
    } catch let error as PairingContextError {
      throw VaultException(.invalidRequest, error.reason, detail: "PairingContext")
    }
    let context = try SigningConfirmationWindow.confirm(content)
    defer { context.invalidate() }
    var blob = try store.read(.master, id: address, reason: nil, authenticated: context)
    defer { blob.wipe() }
    return try signBatch(prepared: prepared, keyBlob: blob)
  }

  // ───────── user presence ─────────

  /// 金库外签名器的本机门：只弹系统认证（生物识别或设备密码），不碰任何 key。
  func confirmUserPresence(reason: String) throws {
    try store.verifyUserPresence(reason: reason)
  }

  // ───────── 手抄备份 ─────────

  /// 开一段手抄备份会话：读 seed 过一次 user presence，熵交给 `BackupSessionStore`，返回会话 id 与词数。
  /// 展示与抽查校验都在原生 view 里凭 id 取词——助记词从不过桥。
  func beginBackupSession(vaultId: String, reason: String) throws -> (sessionId: String, wordCount: Int) {
    guard try store.contains(.seed, id: vaultId) else {
      throw VaultException(.keyNotFound, "vault seed not found")
    }
    var entropy = try store.read(.seed, id: vaultId, reason: reason)
    let wordCount = BackupSessionStore.cellCount(.entropy, secretLength: entropy.count)
    let sessionId = BackupSessionStore.shared.begin(.entropy, secret: Data(entropy))
    entropy.wipe()
    return (sessionId, wordCount)
  }

  /// 私钥展示会话（SIGLA-1485）：读一把确认档 key 过一次 user presence，Rust 取出私钥交给 `BackupSessionStore`。
  /// 导入私钥的手抄备份与单账户私钥导出共用；静默档 key 不可导出（Rust 侧同样拒）。
  func beginKeyExportSession(address: String, reason: String) throws -> (sessionId: String, wordCount: Int) {
    guard try resolveKey(address) == .master else {
      throw VaultException(.policyRejected, "only confirmed-tier keys can be exported", detail: "TierMismatch")
    }
    var blob = try store.read(.master, id: address, reason: reason)
    defer { blob.wipe() }
    var privateKey = try exportPrivateKey(keyBlob: blob)
    let wordCount = BackupSessionStore.cellCount(.privateKey, secretLength: privateKey.count)
    let sessionId = BackupSessionStore.shared.begin(.privateKey, secret: Data(privateKey))
    privateKey.wipe()
    return (sessionId, wordCount)
  }

  func endBackupSession(sessionId: String) {
    BackupSessionStore.shared.end(sessionId)
  }

  // ───────── 云备份（ADR-0183：App 级开关 + 非对称封装） ─────────

  /// 落点是否可用：可用 ⇒ provider；不可用 ⇒ 原因（`NoAccount` / `Unsupported`）。不弹任何 UI。
  func cloudBackupAvailability() -> (provider: String?, reason: String?) {
    do {
      return (try CloudBackupFiles.resolveStore().provider, nil)
    } catch let error as VaultException {
      return (nil, error.detailText ?? "Unsupported")
    } catch {
      return (nil, "Unsupported")
    }
  }

  /// 云端清单：有没有密钥文件 + 各条目的明文头。格式不认识的文件（旧格式 / 损坏 / 头与文件名对不上）不列；
  /// 读不到（离线 / 下载超时）直接抛——调用方据「清单里没有」回退备份状态，读失败不能被当成「没有」。
  func listCloudBackups() throws -> CloudListing {
    let cloud = try CloudBackupFiles.resolveStore()
    var hasKeyFile = false
    var entries: [BackupEntryInfo] = []
    for name in try cloud.listFiles() {
      if name == CloudBackupFiles.keyFile {
        hasKeyFile = true
        continue
      }
      if let info = try Self.entryInfo(String(decoding: try cloud.read(name), as: UTF8.self), named: name) {
        entries.append(info)
      }
    }
    return CloudListing(provider: cloud.provider, hasKeyFile: hasKeyFile, entries: entries)
  }

  /// 打开 iCloud 开关：云端已有密钥文件（别的设备开过 / 重置前开过）⇒ 用密码解开、沿用同一对密钥（错误密码与篡改同一个
  /// `ERR_VAULT_DECRYPTION_FAILED`）；没有 ⇒ 新生成一对（弱密码 ⇒ `ERR_VAULT_WEAK_PASSWORD`，什么都不封、不弹认证）。
  /// 之后**一次** user presence 读出 `wallets` 的全部秘密，连同元数据逐条封装上传；新生成的密钥文件最后写
  /// （它是提交点：中途失败云端不会出现「有密钥文件、缺条目」的半套）。成功后本机钉公钥、存签名私钥。返回是否沿用了既有密钥。
  func enableCloudBackup(
    passwordHandle: String, wallets: [BackupWalletMetadata], reason: String
  ) throws -> Bool {
    var password = try inputs.borrow(passwordHandle, kind: .backupPassword)
    defer { password.wipe() }
    let cloud = try CloudBackupFiles.resolveStore()
    let passwordText = String(decoding: password, as: UTF8.self)
    let joined = try cloud.listFiles().contains(CloudBackupFiles.keyFile)
    let publicKeys: BackupPublicKeys
    var signingKeyBlob: Data
    var newKeyFile: String?
    if joined {
      let keyFile = String(decoding: try cloud.read(CloudBackupFiles.keyFile), as: UTF8.self)
      let unlocked = try unlockBackupKeys(keyFileJson: keyFile, password: passwordText, pinned: nil)
      publicKeys = unlocked.publicKeys()
      signingKeyBlob = unlocked.signingKeyBlob()
    } else {
      let created = try createBackupKeys(password: passwordText)
      publicKeys = created.publicKeys
      signingKeyBlob = created.signingKeyBlob
      newKeyFile = created.keyFileJson
    }
    defer { signingKeyBlob.wipe() }
    var files: [(name: String, data: Data)] = []
    if !wallets.isEmpty {
      let context = try store.authenticatedContext(reason: reason)
      defer { context.invalidate() }
      for metadata in wallets {
        files += try sealWallet(metadata, keys: publicKeys, signingKeyBlob: signingKeyBlob, authenticated: context)
      }
    }
    for file in files { try cloud.write(file.name, data: file.data) }
    if let newKeyFile { try cloud.write(CloudBackupFiles.keyFile, data: Data(newKeyFile.utf8)) }
    try pinBackupKeys(publicKeys, signingKeyBlob: signingKeyBlob)
    // 全部刚上传过：队列里残留的（上一套密钥封的）作废
    CloudBackupOutbox.shared.clear()
    return joined
  }

  /// 开关开着时把一个钱包补进备份（秘密 + 元数据）：过一次 user presence 读秘密，用本机钉住的公钥与签名私钥封装上传，
  /// 不要密码。本机没有备份密钥（开关没开过 / 已重置）⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。
  func backUpWallet(metadata: BackupWalletMetadata, reason: String) throws {
    let cloud = try CloudBackupFiles.resolveStore()
    let pinned = try pinnedBackupKeys()
    let publicKeys = pinned.publicKeys
    var signingKeyBlob = pinned.signingKeyBlob
    defer { signingKeyBlob.wipe() }
    let context = try store.authenticatedContext(reason: reason)
    defer { context.invalidate() }
    let files = try sealWallet(metadata, keys: publicKeys, signingKeyBlob: signingKeyBlob, authenticated: context)
    for file in files { try cloud.write(file.name, data: file.data) }
  }

  /// 开关开着时把非秘密条目排进待上传队列（ADR-0183 决策 4）：元数据用钉住的公钥 + 签名私钥重封，不读秘密、不弹认证、不碰云端。元数据只封金库里有的钱包、种类要对得上——
  /// 被攻破的 JS 不能给别的 `vaultId` 写元数据；整批先封好再入队，任一条不过即一条不排。本机没有备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。
  func queueCloudBackupEntries(wallets: [BackupWalletMetadata]) throws {
    let pinned = try pinnedBackupKeys()
    var signingKeyBlob = pinned.signingKeyBlob
    defer { signingKeyBlob.wipe() }
    let encryptionKey = pinned.publicKeys.encryptionPublicKey
    var files: [(name: String, data: Data)] = []
    for metadata in wallets {
      try requireWallet(vaultId: metadata.vaultId, kind: metadata.kind)
      let sealed = try sealBackupWalletMetadata(
        metadata: metadata, encryptionPublicKey: encryptionKey, signingKeyBlob: signingKeyBlob)
      files.append((CloudBackupFiles.name(of: sealed.info), Data(sealed.fileJson.utf8)))
    }
    for file in files { try CloudBackupOutbox.shared.put(file.name, data: file.data) }
  }

  /// 上传待上传队列：只搬已封好的字节，不读秘密、不弹认证。按序传，第一个失败即停（云端不可用 / 离线时余下的多半也失败）；
  /// 云端失败不抛——没传成的留在队列，作为 `pending` 报出，下次回前台 / 网络恢复再传。
  func flushCloudBackupQueue() -> (uploaded: [QueuedCloudEntry], pending: [QueuedCloudEntry]) {
    let outbox = CloudBackupOutbox.shared
    var queued: [(name: String, operation: CloudBackupOutbox.Operation, entry: QueuedCloudEntry)] = []
    for item in outbox.entries() {
      guard let entry = Self.queuedEntry(item.name, operation: item.operation) else {
        // 认不出的队列文件（损坏）：留着也永远传不上去，丢掉
        outbox.drop(item.name)
        continue
      }
      queued.append((item.name, item.operation, entry))
    }
    guard !queued.isEmpty else { return ([], []) }
    var uploaded: [QueuedCloudEntry] = []
    if let cloud = try? CloudBackupFiles.resolveStore() {
      upload: for item in queued {
        do {
          switch item.operation {
          case .write(let data): try cloud.write(item.name, data: data)
          case .remove: try cloud.delete(item.name)
          }
        } catch {
          break upload
        }
        outbox.complete(item.name, operation: item.operation)
        uploaded.append(item.entry)
      }
    }
    return (uploaded, queued.dropFirst(uploaded.count).map(\.entry))
  }

  /// 一次密码恢复全部：密码解开密钥文件（错误密码 / 篡改同一个 `ERR_VAULT_DECRYPTION_FAILED`）→ 逐条验签解封
  /// （单条被拒——伪造 / 篡改——只计数跳过，不拖垮其余）→ 秘密落金库，seed 按元数据的派生索引（并上 index 0）逐个派生落盘 →
  /// 本机钉这套公钥、存签名私钥（开关随之置开）。写金库条目不需要 user presence；密码就是这道门。没有密钥文件 ⇒
  /// `ERR_VAULT_BACKUP_NOT_FOUND`。
  func restoreCloudBackups(passwordHandle: String) throws -> CloudRestoreAll {
    var password = try inputs.borrow(passwordHandle, kind: .backupPassword)
    defer { password.wipe() }
    try DeviceSecurity.requireSecureDevice()
    let cloud = try CloudBackupFiles.resolveStore()
    let names = try cloud.listFiles()
    guard names.contains(CloudBackupFiles.keyFile) else {
      throw VaultException(.backupNotFound, "cloud backup not found")
    }
    let keyFile = String(decoding: try cloud.read(CloudBackupFiles.keyFile), as: UTF8.self)
    let unlocked = try unlockBackupKeys(
      keyFileJson: keyFile, password: String(decoding: password, as: UTF8.self), pinned: nil)
    var secrets: [(info: BackupEntryInfo, secret: BackupSecret)] = []
    defer { for entry in secrets { wipeSecret(entry.secret) } }
    var metadata: [String: BackupWalletMetadata] = [:]
    var rejected = 0
    for name in names where name != CloudBackupFiles.keyFile {
      let file = String(decoding: try cloud.read(name), as: UTF8.self)
      guard try Self.entryInfo(file, named: name) != nil else { continue }
      let opened: OpenedBackupEntry
      do {
        opened = try unlocked.openEntry(fileJson: file)
      } catch {
        rejected += 1
        continue
      }
      switch opened {
      case let .secret(info, secret): secrets.append((info, secret))
      case let .walletMetadata(info, record): metadata[info.vaultId.lowercased()] = record
      }
    }
    var wallets: [CloudRestoredWallet] = []
    for entry in secrets.sorted(by: { $0.info.sealedAtMs < $1.info.sealedAtMs }) {
      let record = metadata[entry.info.vaultId.lowercased()]
      wallets.append(try persistRestored(entry.secret, metadata: record))
    }
    var signingKeyBlob = unlocked.signingKeyBlob()
    defer { signingKeyBlob.wipe() }
    try pinBackupKeys(unlocked.publicKeys(), signingKeyBlob: signingKeyBlob)
    return CloudRestoreAll(wallets: wallets, rejectedEntries: rejected)
  }

  /// 删云端这个钱包的备份（秘密 + 元数据两个文件，不碰本机金库）。文件不存在不算错。
  func deleteCloudBackup(vaultId: String) throws {
    // 先撤队列：云端没删成也不会被之后的上传带回来
    CloudBackupOutbox.shared.drop(CloudBackupFiles.secret(vaultId: vaultId))
    CloudBackupOutbox.shared.drop(CloudBackupFiles.walletMetadata(vaultId: vaultId))
    let cloud = try CloudBackupFiles.resolveStore()
    try cloud.delete(CloudBackupFiles.secret(vaultId: vaultId))
    try cloud.delete(CloudBackupFiles.walletMetadata(vaultId: vaultId))
  }

  /// 关闭 App 级云备份开关（ADR-0183 决策 1）：删云端**全部**备份文件——条目在先、密钥文件最后（中途失败云端仍是一套
  /// 打得开的备份，核对按缺了的条目回退；开关仍开、可重试）——云端删干净后才删本机备份密钥（钉住的公钥 + 签名私钥）。
  /// 不读任何秘密、不弹认证。
  func disableCloudBackup() throws {
    let cloud = try CloudBackupFiles.resolveStore()
    for name in try cloud.listFiles() where name != CloudBackupFiles.keyFile {
      try cloud.delete(name)
    }
    try cloud.delete(CloudBackupFiles.keyFile)
    try store.delete(.backupKeys, id: Self.backupKeychainId)
    CloudBackupOutbox.shared.clear()
  }

  /// 验证备份密码（ADR-0183 决策 5）：读云端密钥文件，用密码解开并核对解出的公钥对就是本机钉住的那套——错误密码、篡改、
  /// 被换成别的一套密钥文件一律 `ERR_VAULT_DECRYPTION_FAILED`（无 oracle）。不读秘密、不弹认证、不写云端。
  func verifyBackupPassword(passwordHandle: String) throws {
    var password = try inputs.borrow(passwordHandle, kind: .backupPassword)
    defer { password.wipe() }
    _ = try unlockPinnedKeyFile(password: String(decoding: password, as: UTF8.self))
  }

  /// 修改备份密码：先判新密码策略（不满足 ⇒ `ERR_VAULT_WEAK_PASSWORD`，不跑 KDF）→ 当前密码解开密钥文件（同验证的核对）→
  /// 新密码重封同两把私钥、写回。公钥不变 ⇒ 条目一个不动，别的设备钉住的公钥照样可用。不读秘密、不弹认证。
  func changeBackupPassword(currentHandle: String, nextHandle: String) throws {
    var next = try inputs.borrow(nextHandle, kind: .backupPassword)
    defer { next.wipe() }
    let nextText = String(decoding: next, as: UTF8.self)
    guard assessBackupPassword(password: nextText).acceptable else {
      throw VaultException(.weakPassword, "backup password too weak")
    }
    var current = try inputs.borrow(currentHandle, kind: .backupPassword)
    defer { current.wipe() }
    let (cloud, unlocked) = try unlockPinnedKeyFile(password: String(decoding: current, as: UTF8.self))
    let keyFile = try unlocked.rewrapKeyFile(newPassword: nextText)
    try cloud.write(CloudBackupFiles.keyFile, data: Data(keyFile.utf8))
  }

  /// 忘记密码重置（ADR-0183 决策 5）：不要旧密码。先判策略（弱密码 ⇒ 什么都不封、不弹认证）→ 新生成一套备份密钥 →
  /// **一次** user presence 读出 `wallets` 的全部秘密，连同元数据封给新公钥 → **先覆盖**：逐条上传、新密钥文件最后写
  /// （提交点；之前失败旧密钥文件与本机旧密钥都在，云端一个文件不先删）→ 本机钉新公钥、清待上传队列（旧密钥封的作废）→
  /// **后删**：其余条目（仅云端有、新密钥解不开）尽力删除，删不掉的计数回报。
  func resetBackupPassword(
    passwordHandle: String, wallets: [BackupWalletMetadata], reason: String
  ) throws -> (removed: Int, leftover: Int) {
    var password = try inputs.borrow(passwordHandle, kind: .backupPassword)
    defer { password.wipe() }
    let cloud = try CloudBackupFiles.resolveStore()
    let created = try createBackupKeys(password: String(decoding: password, as: UTF8.self))
    let publicKeys = created.publicKeys
    var signingKeyBlob = created.signingKeyBlob
    defer { signingKeyBlob.wipe() }
    var files: [(name: String, data: Data)] = []
    if !wallets.isEmpty {
      let context = try store.authenticatedContext(reason: reason)
      defer { context.invalidate() }
      for metadata in wallets {
        files += try sealWallet(metadata, keys: publicKeys, signingKeyBlob: signingKeyBlob, authenticated: context)
      }
    }
    // 已覆盖了条目再失败 ⇒ `PartialReset`：那些条目已封给新密钥、云端仍是旧密钥文件，两个密码都打不开（JS 据此回退云腿）
    let uploads = files + [(CloudBackupFiles.keyFile, Data(created.keyFileJson.utf8))]
    for (index, file) in uploads.enumerated() {
      do {
        try cloud.write(file.name, data: file.data)
      } catch {
        guard index > 0 else { throw error }
        throw VaultException(.cloudIo, "cloud backup reset interrupted", detail: "PartialReset")
      }
    }
    try pinBackupKeys(publicKeys, signingKeyBlob: signingKeyBlob)
    CloudBackupOutbox.shared.clear()
    let kept = Set(files.map(\.name) + [CloudBackupFiles.keyFile])
    var removed = 0
    var leftover = 0
    // 清单读不到：不知道还剩几个旧文件，按至少一个报（调用方据此不清待删队列）；提交点已过，重置本身算成功
    guard let listed = try? cloud.listFiles() else { return (0, 1) }
    for name in listed where !kept.contains(name) {
      do {
        try cloud.delete(name)
        removed += 1
      } catch {
        leftover += 1
      }
    }
    return (removed, leftover)
  }

  func discardSecretInput(_ handle: String) {
    inputs.discard(handle)
  }

  /// 用密码解开云端密钥文件、核对是本机钉住的那套。本机没有备份密钥 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）；
  /// 云端没有密钥文件 ⇒ `ERR_VAULT_BACKUP_NOT_FOUND`；错误密码 / 篡改 / 不是这套 ⇒ `ERR_VAULT_DECRYPTION_FAILED`。
  private func unlockPinnedKeyFile(password: String) throws -> (CloudBackupStore, UnlockedBackupKeys) {
    var pinned = try pinnedBackupKeys()
    defer { pinned.signingKeyBlob.wipe() }
    let cloud = try CloudBackupFiles.resolveStore()
    guard try cloud.listFiles().contains(CloudBackupFiles.keyFile) else {
      throw VaultException(.backupNotFound, "cloud backup not found")
    }
    let keyFile = String(decoding: try cloud.read(CloudBackupFiles.keyFile), as: UTF8.self)
    let unlocked = try unlockBackupKeys(keyFileJson: keyFile, password: password, pinned: pinned.publicKeys)
    return (cloud, unlocked)
  }

  /// 文件的明文头；不认识（旧格式 / 损坏）或头与文件名对不上 ⇒ nil（不算条目，也不算被拒）。
  private static func entryInfo(_ file: String, named name: String) throws -> BackupEntryInfo? {
    guard let info = try? inspectBackupEntry(fileJson: file), CloudBackupFiles.name(of: info) == name else {
      return nil
    }
    return info
  }

  /// 队列文件 → 上报 JS 的条目：写入读明文头（与清单同一判据，头与文件名对不上的不认）；删除项不再有。
  private static func queuedEntry(_ name: String, operation: CloudBackupOutbox.Operation) -> QueuedCloudEntry? {
    switch operation {
    case .write(let data):
      guard let info = try? entryInfo(String(decoding: data, as: UTF8.self), named: name) else { return nil }
      return QueuedCloudEntry(vaultId: info.vaultId, kind: SiglaKeyVaultModule.encode(info.kind), removal: false)
    case .remove:
      // 备份里没有会被删的条目了：残留的删除队列项认不出，交给 flush 丢掉
      return nil
    }
  }

  /// 开关开着（本机钉着备份密钥）时把刚落金库的秘密当场封进待上传队列（ADR-0183 决策 3）：秘密此刻就在手里，不再读一次、
  /// 不弹认证。封不成（没开 / 备份密钥损坏 / 队列写不进）不拖垮新建与导入——返回 false，壳照「开关关着」带进备份选择。
  private func queueNewSecret(_ secret: BackupSecret, vaultId: String) -> Bool {
    defer { wipeSecret(secret) }
    guard (try? store.contains(.backupKeys, id: Self.backupKeychainId)) == true,
      var pinned = try? pinnedBackupKeys()
    else { return false }
    defer { pinned.signingKeyBlob.wipe() }
    do {
      let sealed = try sealBackupSecret(
        secret: secret, encryptionPublicKey: pinned.publicKeys.encryptionPublicKey,
        signingKeyBlob: pinned.signingKeyBlob)
      guard sealed.info.vaultId.lowercased() == vaultId.lowercased() else { return false }
      try CloudBackupOutbox.shared.put(CloudBackupFiles.name(of: sealed.info), data: Data(sealed.fileJson.utf8))
      return true
    } catch {
      return false
    }
  }

  /// 金库里有这个钱包、种类与声明的一致（seed 钱包有 seed 条目；导入私钥钱包只有那把确认档 key）。不读条目、不弹认证。
  private func requireWallet(vaultId: String, kind: BackupKind) throws {
    let isSeed = try store.contains(.seed, id: vaultId)
    guard try isSeed || store.contains(.master, id: vaultId) else {
      throw VaultException(.keyNotFound, "vault seed not found")
    }
    guard isSeed == (kind == .seed) else {
      throw VaultException(.invalidRequest, "wallet kind does not match the vault", detail: "WalletKind")
    }
  }

  /// 一个钱包的两个条目：秘密（用已认证 context 读，Rust 自算 `vaultId`）+ 元数据。秘密算出的 `vaultId` 必须就是元数据
  /// 声明的那个，种类也要对得上——被攻破的 JS 不能借「备份钱包 A」把钱包 B 的秘密封进 A 的名下。
  private func sealWallet(
    _ metadata: BackupWalletMetadata, keys: BackupPublicKeys, signingKeyBlob: Data, authenticated: LAContext
  ) throws -> [(name: String, data: Data)] {
    let secret = try readBackupSecret(vaultId: metadata.vaultId, kind: metadata.kind, authenticated: authenticated)
    defer { wipeSecret(secret) }
    let sealedSecret = try sealBackupSecret(
      secret: secret, encryptionPublicKey: keys.encryptionPublicKey, signingKeyBlob: signingKeyBlob)
    guard sealedSecret.info.vaultId.lowercased() == metadata.vaultId.lowercased() else {
      throw VaultException(.internalError, "sealed backup belongs to another wallet", detail: "WalletMembership")
    }
    let sealedMetadata = try sealBackupWalletMetadata(
      metadata: metadata, encryptionPublicKey: keys.encryptionPublicKey, signingKeyBlob: signingKeyBlob)
    return [
      (CloudBackupFiles.name(of: sealedSecret.info), Data(sealedSecret.fileJson.utf8)),
      (CloudBackupFiles.name(of: sealedMetadata.info), Data(sealedMetadata.fileJson.utf8)),
    ]
  }

  private func wipeSecret(_ secret: BackupSecret) {
    switch secret {
    case .seed(var entropy): entropy.wipe()
    case .importedKey(var privateKey): privateKey.wipe()
    }
  }

  /// 恢复出的秘密落金库：seed 按元数据的派生索引（并上 index 0）逐个派生落盘；导入私钥落那一把。元数据缺失 / 种类对不上
  /// ⇒ 只恢复 index 0、不带名字。账户名与隐藏状态原样交回 JS（归 account）。
  private func persistRestored(_ secret: BackupSecret, metadata: BackupWalletMetadata?) throws -> CloudRestoredWallet {
    switch secret {
    case .seed(let entropy):
      let record = metadata?.kind == .seed ? metadata : nil
      let saved = Dictionary(
        (record?.accounts ?? []).map { ($0.index, $0) }, uniquingKeysWith: { first, _ in first })
      let indices = Set(saved.keys).union([0]).sorted()
      let (wallet, _) = try persistSeed(entropy)
      var accounts: [CloudRestoredAccount] = []
      for index in indices {
        var material = try deriveMasterKey(entropy: entropy, index: index)
        defer { material.keyBlob.wipe() }
        _ = try store.insert(.master, id: material.address, data: material.keyBlob)
        accounts.append(
          CloudRestoredAccount(
            index: Int(index), address: material.address, name: saved[index]?.name,
            hidden: saved[index]?.hidden ?? false))
      }
      return CloudRestoredWallet(wallet: wallet, kind: .seed, walletName: record?.walletName, accounts: accounts)
    case .importedKey(let privateKey):
      var material = try importMasterKey(privateKey: privateKey)
      defer { material.keyBlob.wipe() }
      let inserted = try store.insert(.master, id: material.address, data: material.keyBlob)
      let wallet = WalletImport(vaultId: material.address, address: material.address, alreadyExisted: !inserted)
      let name = metadata?.kind == .importedKey ? metadata?.accounts.first?.name : nil
      return CloudRestoredWallet(
        wallet: wallet, kind: .importedKey, walletName: nil,
        accounts: [CloudRestoredAccount(index: 0, address: material.address, name: name, hidden: false)])
    }
  }

  /// 被备份的秘密：seed 钱包读熵，导入私钥钱包读那把确认档 key 再取私钥。用调用方已认证的 context 读（不再弹认证）。
  /// 种类以金库为准，与声明的不符 ⇒ 拒。装进 `BackupSecret` 的 `Data` 是写时复制的值：Swift 侧清不到 UniFFI 拷进 Rust
  /// 前的那份缓冲（`Data.wipe` 的已知限制，同 KeychainStore 注释）；Rust 侧进门即 `SecretGuard` 清零。
  private func readBackupSecret(vaultId: String, kind: BackupKind, authenticated: LAContext) throws -> BackupSecret {
    try requireWallet(vaultId: vaultId, kind: kind)
    if kind == .seed {
      var entropy = try store.read(.seed, id: vaultId, reason: nil, authenticated: authenticated)
      defer { entropy.wipe() }
      return .seed(entropy: Data(entropy))
    }
    var blob = try store.read(.master, id: vaultId, reason: nil, authenticated: authenticated)
    defer { blob.wipe() }
    return .importedKey(privateKey: try exportPrivateKey(keyBlob: blob))
  }

  /// 钉住备份公钥 + 存签名私钥：同一条 Keychain 条目（ThisDeviceOnly、无 user presence；JS 写不到），整体替换。
  private func pinBackupKeys(_ keys: BackupPublicKeys, signingKeyBlob: Data) throws {
    var record = keys.encryptionPublicKey + keys.signingPublicKey + signingKeyBlob
    defer { record.wipe() }
    try store.replace(.backupKeys, id: Self.backupKeychainId, data: record)
  }

  /// 本机这套备份密钥：钉住的公钥 + 签名私钥 blob（调用方用完清零）。没有 ⇒ `ERR_VAULT_KEY_NOT_FOUND`（detail `BackupKeys`）。
  private func pinnedBackupKeys() throws -> (publicKeys: BackupPublicKeys, signingKeyBlob: Data) {
    guard try store.contains(.backupKeys, id: Self.backupKeychainId) else {
      throw VaultException(.keyNotFound, "cloud backup keys not found", detail: "BackupKeys")
    }
    var record = try store.read(.backupKeys, id: Self.backupKeychainId, reason: nil)
    defer { record.wipe() }
    guard record.count > 64 else {
      throw VaultException(.internalError, "pinned backup keys are corrupt", detail: "BackupKeys")
    }
    return (
      BackupPublicKeys(
        encryptionPublicKey: record.subdata(in: 0..<32), signingPublicKey: record.subdata(in: 32..<64)),
      record.subdata(in: 64..<record.count)
    )
  }

  /// 备份密钥 Keychain 条目的 id（全机一份）。
  private static let backupKeychainId = "current"

  // ───────── 清单 / 删除 ─────────

  /// 金库里的 seed 与 key（备份密钥两条是内部条目，不列）。
  func listEntries() throws -> [(kind: VaultEntryKind, id: String)] {
    try store.list().filter { [.seed, .master, .silent].contains($0.kind) }
  }

  /// 这一条静默档 key 在不在。只查 `silent:<address>`，不列全库、不弹认证。
  /// 全量 `list()` 在真机上会扫到确认档条目，不可交互 context 被 SEP 整批拒（SIGLA-1581）。
  func hasSilentKey(_ address: String) throws -> Bool {
    try store.contains(.silent, id: address)
  }

  /// 删确认档 key / seed 是不可逆的毁钥动作：先过一次 user presence（读一次条目即认证），JS 被攻破也不能静默删。
  /// 静默档 key 可随时重生成，删除不弹认证。条目不存在不算错。
  func deleteKey(address: String, reason: String) throws {
    if try store.contains(.master, id: address) {
      var proof = try store.read(.master, id: address, reason: reason)
      proof.wipe()
      try store.delete(.master, id: address)
    }
    try store.delete(.silent, id: address)
  }

  /// 销毁整个本地钱包（SIGLA-1485）：只过**一次** user presence——读一次 seed（导入私钥钱包读那把 key）即认证，与条目 ACL
  /// 绑在一起；逐把读会按账户数弹认证，中途取消还会留下半个钱包。删之前核对 `addresses` 确属本钱包（seed 的前
  /// `walletAccountLimit` 个派生地址 / 导入私钥自身），被攻破的 JS 不能借「删这个钱包」的一次认证捎带删别的钱包的 key。
  /// 认证在先、核对在后、删除最后：取消或核对不过即什么都不删。
  func destroyWallet(vaultId: String, addresses: [String], reason: String) throws {
    let requested = Set(addresses.map { $0.lowercased() })
    if try store.contains(.seed, id: vaultId) {
      var entropy = try store.read(.seed, id: vaultId, reason: reason)
      defer { entropy.wipe() }
      var owned = Set<String>()
      for index in 0..<Self.walletAccountLimit {
        var material = try deriveMasterKey(entropy: entropy, index: index)
        material.keyBlob.wipe()
        owned.insert(material.address.lowercased())
      }
      guard requested.isSubset(of: owned) else {
        throw VaultException(.invalidRequest, "address does not belong to this wallet", detail: "WalletMembership")
      }
    } else {
      guard requested.isSubset(of: [vaultId.lowercased()]) else {
        throw VaultException(.invalidRequest, "address does not belong to this wallet", detail: "WalletMembership")
      }
      guard try store.contains(.master, id: vaultId) else { return }
      var proof = try store.read(.master, id: vaultId, reason: reason)
      proof.wipe()
    }
    for address in requested { try store.delete(.master, id: address) }
    try store.delete(.seed, id: vaultId)
  }

  /// 重置钱包（SIGLA-1531）：只过**一次** user presence（纯认证面，不读任何条目），再删金库**全部**条目——seed、确认档 key、
  /// 静默档 agent key、本机备份密钥（签名私钥与钉住的公钥 ⇒ 开关随之关），一把不留。云备份文件在 iCloud 里，不碰
  /// （重置后可凭备份密码恢复）。逐个钱包 `destroyWallet` 会按钱包数弹认证，
  /// 中途取消还会留下半个金库。认证在先、删除在后：取消 ⇒ 什么都不删；条目不存在不算错。
  func destroyAll(reason: String) throws {
    // 认证换来的 context 交给紧接着的整批 list / delete：真机上不可交互 context 碰确认档条目会被 SEP 拒（InteractionNotAllowed）
    let context = try store.authenticatedContext(reason: reason)
    defer { context.invalidate() }
    for entry in try store.list(authenticated: context) {
      try store.delete(entry.kind, id: entry.id, authenticated: context)
    }
    // 备份密钥随金库清空了：队列里封给它的条目再也传不了（重置保留的是云端，不是本机队列）
    CloudBackupOutbox.shared.clear()
  }

  /// 一粒 seed 最多挂几个派生账户（与 `@sigla/wallet` 的 `LOCAL_WALLET_ACCOUNT_LIMIT` 同值）：派生索引取最小未占用值，
  /// 故挂着的账户索引恒在 `0..<walletAccountLimit` 内。
  static let walletAccountLimit: UInt32 = 10

  func deleteSeed(vaultId: String, reason: String) throws {
    guard try store.contains(.seed, id: vaultId) else { return }
    var proof = try store.read(.seed, id: vaultId, reason: reason)
    proof.wipe()
    try store.delete(.seed, id: vaultId)
  }

  // ───────── 秘密输入 ─────────

  /// 原生输入 view 的即时格式判断（只回布尔给 JS）：助记词走 Rust 的 BIP-39 词表 + checksum，私钥走十六进制解码。
  static func isWellFormed(_ kind: SecretInputStore.Kind, input: Data) -> Bool {
    switch kind {
    case .mnemonic:
      guard var entropy = try? mnemonicEntropyFromPhrase(phrase: String(decoding: input, as: UTF8.self)) else {
        return false
      }
      entropy.wipe()
      return true
    case .privateKey:
      guard var key = try? decodePrivateKeyHex(input) else { return false }
      key.wipe()
      return true
    case .backupPassword:
      return !input.isEmpty
    }
  }

  // ───────── Debug ─────────

  func stageSecretInput(kind: SecretInputStore.Kind, secret: String) -> String {
    inputs.stage(kind, secret: Data(secret.utf8))
  }

  // ───────── 内部 ─────────

  /// seed 先写、index-0 key 后写；后者失败回滚前者，不留半个钱包。已存在 ⇒ 不覆盖、报 alreadyExisted。
  /// `masterInserted`：index-0 master 是这次新写入的（seed 新但该 key 先前已由私钥导入 ⇒ false）。
  private func persistSeed(_ entropy: Data) throws -> (wallet: WalletImport, masterInserted: Bool) {
    var material = try deriveMasterKey(entropy: entropy, index: 0)
    defer { material.keyBlob.wipe() }
    let vaultId = material.address
    guard try store.insert(.seed, id: vaultId, data: entropy) else {
      return (WalletImport(vaultId: vaultId, address: vaultId, alreadyExisted: true), false)
    }
    let masterInserted: Bool
    do {
      masterInserted = try store.insert(.master, id: vaultId, data: material.keyBlob)
    } catch {
      try? store.delete(.seed, id: vaultId)
      throw error
    }
    return (WalletImport(vaultId: vaultId, address: vaultId, alreadyExisted: false), masterInserted)
  }

  private func requireSilentKey(_ address: String) throws {
    guard try resolveKey(address) == .silent else {
      throw VaultException(
        .policyRejected, "confirmed-tier keys sign only through the native confirmation", detail: "ConfirmationRequired")
    }
  }

  private func resolveKey(_ address: String) throws -> VaultEntryKind {
    if try store.contains(.master, id: address) { return .master }
    if try store.contains(.silent, id: address) { return .silent }
    throw VaultException(.keyNotFound, "no vault key for this address")
  }

  /// `0x` 可选、64 个十六进制字符；不合法一律 `ERR_VAULT_INVALID_PRIVATE_KEY`（不回显输入）。
  static func decodePrivateKeyHex(_ input: Data) throws -> Data {
    var bytes = [UInt8](input)
    defer { bytes.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
    var start = 0
    var end = bytes.count
    while start < end, bytes[start] == 0x20 || bytes[start] == 0x0A { start += 1 }
    while end > start, bytes[end - 1] == 0x20 || bytes[end - 1] == 0x0A { end -= 1 }
    if end - start >= 2, bytes[start] == 0x30, bytes[start + 1] | 0x20 == 0x78 { start += 2 }
    guard end - start == 64 else { throw VaultException(.invalidPrivateKey, "invalid private key") }
    var out = Data(count: 32)
    for i in 0..<32 {
      guard let hi = nibble(bytes[start + 2 * i]), let lo = nibble(bytes[start + 2 * i + 1]) else {
        out.wipe()
        throw VaultException(.invalidPrivateKey, "invalid private key")
      }
      out[i] = hi << 4 | lo
    }
    return out
  }

  private static func nibble(_ c: UInt8) -> UInt8? {
    switch c {
    case 0x30...0x39: return c - 0x30
    case 0x61...0x66: return c - 0x61 + 10
    case 0x41...0x46: return c - 0x41 + 10
    default: return nil
    }
  }

  static func hex(_ data: Data) -> String {
    "0x" + data.map { String(format: "%02x", $0) }.joined()
  }
}

extension ConfirmationPreview {
  init(_ preview: SigningPreview) {
    self.init(
      action: preview.action,
      chainId: preview.chainId,
      fields: preview.fields.map { (name: $0.name, value: $0.value) },
      ownHyperEvmDestination: preview.notes.contains(.ownHyperEvmDestination),
      pairingLogin: preview.notes.lazy.compactMap { note -> PairingLoginNote? in
        guard case .pairingLogin(let summary) = note else { return nil }
        return PairingLoginNote(account: summary.account, agentName: summary.trading?.agentName)
      }.first,
      botAuthorization: preview.notes.lazy.compactMap { note -> BotAuthorizationNote? in
        guard case .botAgentAuthorization(let kind, let validUntilMs) = note else { return nil }
        let mapped: BotAuthorizationNote.Kind =
          switch kind {
          case .activate: .activate
          case .rotate: .rotate
          case .revoke: .revoke
          }
        return BotAuthorizationNote(kind: mapped, validUntilMs: validUntilMs)
      }.first,
      agentRemoval: preview.notes.contains(.agentRemoval),
      summary: preview.summary.map(IntentSummary.init))
  }
}

extension IntentSummary {
  /// UniFFI `PreviewSummary` → 原生形态。逐枚举穷尽 switch：Rust 新增意图 / 风险档 / 流向端而这里不补，编译不过。
  init(_ summary: PreviewSummary) {
    let intent: Intent =
      switch summary.intent {
      case .signIn: .signIn
      case .createAccountAndSignIn: .createAccountAndSignIn
      case .enableTrading: .enableTrading
      case .authorizeDeviceAgent: .authorizeDeviceAgent
      case .authorizeBot: .authorizeBot
      case .revokeBot: .revokeBot
      case .removeAgent: .removeAgent
      case .approveBuilderFee: .approveBuilderFee
      case .withdrawUsdc: .withdrawUsdc
      case .withdrawUsdcCctp: .withdrawUsdcCctp
      case .sendSpotToken: .sendSpotToken
      case .sendAsset: .sendAsset
      case .transferToOwnHyperEvm: .transferToOwnHyperEvm
      case .transferBetweenPerpsAndSpot: .transferBetweenPerpsAndSpot
      case .stakingDeposit: .stakingDeposit
      case .stakingWithdraw: .stakingWithdraw
      case .delegate: .delegate
      case .undelegate: .undelegate
      case .linkStakingAccount: .linkStakingAccount
      case .changeAccountMode: .changeAccountMode
      case .depositUsdc: .depositUsdc
      case .approveUsdcForCoreDeposit: .approveUsdcForCoreDeposit
      case .depositUsdcToCore: .depositUsdcToCore
      case .moveHypeToCore: .moveHypeToCore
      }
    let risk: Risk =
      switch summary.risk {
      case .low: .low
      case .fundsOut: .fundsOut
      case .grantOrIrreversible: .grantOrIrreversible
      }
    func endpoint(_ value: FlowEndpoint?) -> Endpoint? {
      guard let value else { return nil }
      return switch value {
      case .hyperliquid: .hyperliquid
      case .perps: .perps
      case .spot: .spot
      case .staking: .staking
      case .validator: .validator
      case .arbitrum: .arbitrum
      case .hyperEvm: .hyperEvm
      }
    }
    self.init(
      intent: intent, risk: risk, amount: summary.amount.map { Amount(value: $0.value, unit: $0.unit) },
      from: endpoint(summary.from), to: endpoint(summary.to), destination: summary.destination)
  }
}
