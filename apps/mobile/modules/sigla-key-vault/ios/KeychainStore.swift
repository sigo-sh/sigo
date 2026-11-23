import Foundation
import LocalAuthentication
import Security

// 金库条目的形态。条目名 = `<kind>:<id 小写>`，id 对 seed 是 vaultId（= index-0 地址），对 key 是该 key 的地址，
// 对两个备份条目恒为 `BackupKeychain.id`。
enum VaultEntryKind: String, CaseIterable {
  /// 助记词熵。确认档 ACL（读要 user presence）。
  case seed
  /// 确认档 key blob（派生地址 / 导入私钥）。确认档 ACL。
  case master
  /// 静默档 key blob。无 user presence，但同样 WhenPasscodeSetThisDeviceOnly。
  case silent
  /// 本机这套云备份密钥（ADR-0183）= 钉住的加密公钥 ‖ 签名公钥（各 32 B）‖ 签名私钥 blob，一条存、一次替换（公钥与签名私钥
  /// 永远成对，不会出现半新半旧）。无 user presence——签名私钥解不开任何备份；放 Keychain 是为了 JS 写不到。
  case backupKeys

  var requiresUserPresence: Bool { self == .seed || self == .master }
}

// Keychain 读写与 ACL（ADR-0177 存储决议）：
// - `kSecClassGenericPassword` + `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`：关掉锁屏密码即被系统删除、
//   不进 iCloud Keychain（ThisDeviceOnly 天然不可同步）、不随加密备份迁到新设备。
// - seed / master 另加 `.userPresence`（生物识别或设备密码），每次读都弹系统认证，无复用窗口。确认档签名的认证
//   由原生确认面（`SigningConfirmationWindow`）发起，那个已认证 context 只用于紧接着的一次读。
// - 不设 `kSecAttrAccessGroup`：落 App 自己的默认 group，扩展 / 同 team 其他 App 都读不到。
struct KeychainStore {
  static let service = "pro.sigla.keyvault.v1"

  /// 写入新条目；已存在返回 false 且不覆盖（导入同一把 key 幂等，不会被二次导入改写 ACL）。
  func insert(_ kind: VaultEntryKind, id: String, data: Data) throws -> Bool {
    var query = baseQuery(kind, id: id)
    query[kSecValueData as String] = data
    if kind.requiresUserPresence {
      var error: Unmanaged<CFError>?
      guard
        let access = SecAccessControlCreateWithFlags(
          nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, &error)
      else {
        throw VaultException(.storage, "cannot create access control", detail: "AccessControl")
      }
      query[kSecAttrAccessControl as String] = access
    } else {
      query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
    }
    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem { return false }
    guard status == errSecSuccess else { throw VaultException.from(status: status, operation: "add") }
    return true
  }

  /// 读条目。确认档条目在这里弹系统认证（`reason` 是认证面副标题）；静默档不弹。
  /// 传入 `authenticated`（原生确认面上刚认证过的 context）则不再弹，直接交给 Keychain。
  /// 调用方负责用完清零返回的 `Data`。
  func read(_ kind: VaultEntryKind, id: String, reason: String?, authenticated: LAContext? = nil) throws
    -> Data
  {
    var query = baseQuery(kind, id: id)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    if kind.requiresUserPresence {
      query[kSecUseAuthenticationContext as String] =
        try authenticated ?? authenticate(reason: reason ?? "")
    }
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess, let data = result as? Data else {
      throw VaultException.from(status: status, operation: "read")
    }
    return data
  }

  /// 只查属性、不读数据、不弹认证。
  func contains(_ kind: VaultEntryKind, id: String) throws -> Bool {
    var query = baseQuery(kind, id: id)
    query[kSecReturnAttributes as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext as String] = nonInteractiveContext()
    let status = SecItemCopyMatching(query as CFDictionary, nil)
    switch status {
    case errSecSuccess, errSecInteractionNotAllowed: return true
    case errSecItemNotFound: return false
    default: throw VaultException.from(status: status, operation: "lookup")
    }
  }

  /// 删条目；不存在不算错（删除是幂等的）。传入 `authenticated`（刚认证过的 context）则交给 Keychain 复用。
  func delete(_ kind: VaultEntryKind, id: String, authenticated: LAContext? = nil) throws {
    var query = baseQuery(kind, id: id)
    if let authenticated { query[kSecUseAuthenticationContext as String] = authenticated }
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw VaultException.from(status: status, operation: "delete")
    }
  }

  /// 列出本 App 全部金库条目（只读属性，不弹认证）。传入 `authenticated`（刚认证过的 context）则用它代替不可交互 context——
  /// 真机上确认档条目的 ACL 由 Secure Enclave 强制，不可交互 context 查属性会整批返回 `errSecInteractionNotAllowed`。
  func list(authenticated: LAContext? = nil) throws -> [(kind: VaultEntryKind, id: String)] {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecReturnAttributes as String: true,
      kSecMatchLimit as String: kSecMatchLimitAll,
      kSecUseAuthenticationContext as String: authenticated ?? nonInteractiveContext(),
    ]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let items = result as? [[String: Any]] else {
      throw VaultException.from(status: status, operation: "list")
    }
    return items.compactMap { item in
      guard let account = item[kSecAttrAccount as String] as? String else { return nil }
      let parts = account.split(separator: ":", maxSplits: 1).map(String.init)
      guard parts.count == 2, let kind = VaultEntryKind(rawValue: parts[0]) else { return nil }
      return (kind, parts[1])
    }
  }

  private func baseQuery(_ kind: VaultEntryKind, id: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccount as String: "\(kind.rawValue):\(id.lowercased())",
      kSecAttrSynchronizable as String: false,
    ]
  }

  /// 只要 user presence、不读任何条目（金库外的签名器——Privy TEE——签 master 前的本机门，ADR-0177 决策 4）。
  /// 与确认档读同一个系统认证面、同一套错误映射；不留可复用的已认证 context。
  func verifyUserPresence(reason: String) throws {
    _ = try authenticate(reason: reason)
  }

  /// 一次 user presence 换一个已认证 context，供紧接着的一批确认档读复用（开云备份开关时一次读出本机全部秘密，ADR-0183）。
  /// 调用方用完立即 `invalidate`。
  func authenticatedContext(reason: String) throws -> LAContext {
    try authenticate(reason: reason)
  }

  /// 覆盖写（非确认档条目）：先删后写。只给备份密钥与钉住的公钥用——它们随开关重开 / 恢复整体替换。
  func replace(_ kind: VaultEntryKind, id: String, data: Data) throws {
    guard !kind.requiresUserPresence else {
      throw VaultException(.invalidRequest, "confirmed-tier entries are insert-only", detail: "Replace")
    }
    try delete(kind, id: id)
    _ = try insert(kind, id: id, data: data)
  }

  /// 确认档的两道闸：先显式 `evaluatePolicy(.deviceOwnerAuthentication)` 弹系统认证面，再把**这同一个已认证 context**
  /// 交给 Keychain 读——真机上条目的 `.userPresence` ACL 由 Secure Enclave 强制、认证与读取绑在一起；
  /// 模拟器没有 SEP、不强制 Keychain ACL（实测读确认档条目零弹窗），显式这一步让认证面在两种环境下行为一致。
  /// 每次新建 context、复用窗口 0：一次认证只换一次读，不缓存。调用方在后台队列，这里同步等用户完成认证。
  private func authenticate(reason: String) throws -> LAContext {
    let done = DispatchSemaphore(value: 0)
    var outcome: Result<LAContext, VaultException> = .failure(Self.map(authError: LAError(.authenticationFailed)))
    Self.evaluateUserPresence(reason: reason) { result in
      outcome = result
      done.signal()
    }
    done.wait()
    return try outcome.get()
  }

  /// 非阻塞版：原生确认面在主线程点确认时发起（SIGLA-1502）。同一套认证面、同一套错误映射；回调在 LocalAuthentication
  /// 的私有队列上。成功交出的 context 由调用方用于紧接着的一次 Keychain 读、用完 `invalidate`。
  static func evaluateUserPresence(reason: String, completion: @escaping (Result<LAContext, VaultException>) -> Void) {
    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.localizedReason = reason
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, error in
      if success {
        completion(.success(context))
      } else {
        completion(.failure(map(authError: error ?? LAError(.authenticationFailed))))
      }
    }
  }

  private static func map(authError error: Error) -> VaultException {
    switch LAError.Code(rawValue: (error as NSError).code) {
    case .userCancel, .appCancel, .systemCancel, .userFallback:
      return VaultException(.userCanceled, "user canceled authentication")
    case .passcodeNotSet:
      return VaultException(.deviceNotSecure, "device passcode is not set")
    case .biometryLockout:
      return VaultException(.authFailed, "authentication locked out", detail: "Lockout")
    default:
      return VaultException(.authFailed, "authentication failed", detail: "LAError:\((error as NSError).code)")
    }
  }

  private func nonInteractiveContext() -> LAContext {
    let context = LAContext()
    context.interactionNotAllowed = true
    return context
  }
}

extension Data {
  /// 尽力清零：只清得到本进程可写的缓冲。Keychain 读回的 `Data` 底下是不可变 CFData，`resetBytes` 会先写时复制、
  /// 原缓冲清不到——Swift / Security.framework 侧没有可靠清零手段，这是 ADR-0177 选 Rust 持有秘密的原因之一。
  mutating func wipe() {
    guard !isEmpty else { return }
    resetBytes(in: startIndex..<endIndex)
  }
}
