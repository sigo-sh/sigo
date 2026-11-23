import ExpoModulesCore

// 错误映射：Rust `KeyVaultError` / Keychain `OSStatus` / LocalAuthentication → 稳定错误码（JS 侧 `KeyVaultErrorCode` 同表）。
// 码表两端（Swift / Kotlin）逐字一致；`detail` 以 `[detail] ` 前缀写进 message，JS 门面解析。
// 任何错误都不携带秘密材料：助记词错误只报位置，备份解密失败不区分原因（Rust 侧已保证）。
enum VaultErrorCode: String {
  case deviceNotSecure = "ERR_VAULT_DEVICE_NOT_SECURE"
  case securityLevelRefused = "ERR_VAULT_SECURITY_LEVEL_REFUSED"
  case deviceUnsupported = "ERR_VAULT_DEVICE_UNSUPPORTED"
  case userCanceled = "ERR_VAULT_USER_CANCELED"
  case authFailed = "ERR_VAULT_AUTH_FAILED"
  case keyNotFound = "ERR_VAULT_KEY_NOT_FOUND"
  case keyInvalidated = "ERR_VAULT_KEY_INVALIDATED"
  case inputNotFound = "ERR_VAULT_INPUT_NOT_FOUND"
  case invalidMnemonic = "ERR_VAULT_INVALID_MNEMONIC"
  case invalidPrivateKey = "ERR_VAULT_INVALID_PRIVATE_KEY"
  case invalidRequest = "ERR_VAULT_INVALID_REQUEST"
  case policyRejected = "ERR_VAULT_POLICY_REJECTED"
  case signingFailed = "ERR_VAULT_SIGNING_FAILED"
  case weakPassword = "ERR_VAULT_WEAK_PASSWORD"
  case decryptionFailed = "ERR_VAULT_DECRYPTION_FAILED"
  case backupUnsupported = "ERR_VAULT_BACKUP_UNSUPPORTED"
  case backupNotFound = "ERR_VAULT_BACKUP_NOT_FOUND"
  case cloudUnavailable = "ERR_VAULT_CLOUD_UNAVAILABLE"
  case cloudIo = "ERR_VAULT_CLOUD_IO"
  case storage = "ERR_VAULT_STORAGE"
  case internalError = "ERR_VAULT_INTERNAL"
}

final class VaultException: Exception, @unchecked Sendable {
  private let text: String
  private let vaultCode: VaultErrorCode
  private let detail: String?

  init(_ code: VaultErrorCode, _ message: String, detail: String? = nil) {
    text = detail.map { "[\($0)] \(message)" } ?? message
    vaultCode = code
    self.detail = detail
    super.init()
  }

  /// `[detail] message` 里的 detail（没有 = nil）。
  var detailText: String? { detail }

  override var reason: String { text }
  override var code: String { vaultCode.rawValue }
  // expo 把被 reject 的异常经 JavaScriptThrowable.message 交给 JS，默认是 String(reflecting:) = debugDescription
  // （带类名与 Swift 文件行号）。码表约定 JS 只拿 `[detail] message` 这一句。
  override var debugDescription: String { text }
}

extension VaultException {
  /// Rust 核心错误 → 码表。
  static func from(core error: KeyVaultError) -> VaultException {
    switch error {
    case let .InvalidMnemonic(issue):
      let detail: String
      switch issue {
      case .badWordCount: detail = "BadWordCount"
      case let .unknownWord(index): detail = "UnknownWord:\(index)"
      case .badChecksum: detail = "BadChecksum"
      }
      return VaultException(.invalidMnemonic, "invalid mnemonic", detail: detail)
    case .InvalidPrivateKey:
      return VaultException(.invalidPrivateKey, "invalid private key")
    case let .PolicyRejected(reason):
      return VaultException(.policyRejected, "rejected by signing policy", detail: policyDetail(reason))
    case let .InvalidTypedData(msg):
      return VaultException(.invalidRequest, "invalid typed data: \(msg)", detail: "TypedData")
    case let .InvalidTransaction(msg):
      return VaultException(.invalidRequest, "invalid transaction: \(msg)", detail: "Transaction")
    case .UnsupportedWordCount:
      return VaultException(.invalidRequest, "unsupported word count", detail: "WordCount")
    case .InvalidDerivationIndex:
      return VaultException(.invalidRequest, "invalid derivation index", detail: "DerivationIndex")
    case .SigningFailed:
      return VaultException(.signingFailed, "signing failed")
    case let .InvalidBatch(msg):
      return VaultException(.invalidRequest, "invalid signing batch: \(msg)", detail: "Batch")
    case .BatchExpired:
      return VaultException(.invalidRequest, "prepared batch expired", detail: "BatchExpired")
    case .BatchConsumed:
      return VaultException(.invalidRequest, "prepared batch already consumed", detail: "BatchConsumed")
    case .SignerMismatch:
      return VaultException(.invalidRequest, "key does not match the prepared signer", detail: "SignerMismatch")
    case .InvalidEntropy, .InvalidKeyBlob:
      // 落盘材料解不开 = 存储损坏，不是调用方的错
      return VaultException(.internalError, "stored key material is corrupt")
    case .ExportNotAllowed:
      return VaultException(.policyRejected, "only confirmed-tier keys can be exported", detail: "TierMismatch")
    case .WeakPassword:
      return VaultException(.weakPassword, "backup password too weak")
    case .DecryptionFailed:
      // 密码错误 / 文件被篡改同一句，不区分（Rust 侧已保证）
      return VaultException(.decryptionFailed, "backup could not be decrypted")
    case .UnsupportedEnvelope, .MalformedEnvelope:
      return VaultException(.backupUnsupported, "backup file is not readable by this app version")
    case .InvalidBackupMetadata:
      return VaultException(.internalError, "backup metadata is invalid", detail: "BackupMetadata")
    }
  }

  /// 任意错误 → 码表（已是 VaultException 原样透传）。
  static func wrap(_ error: Error) -> VaultException {
    if let vault = error as? VaultException { return vault }
    if let core = error as? KeyVaultError { return from(core: core) }
    return VaultException(.internalError, String(describing: error))
  }

  /// Keychain `OSStatus` → 码表。
  static func from(status: OSStatus, operation: String) -> VaultException {
    switch status {
    case errSecUserCanceled:
      return VaultException(.userCanceled, "user canceled authentication")
    case errSecAuthFailed:
      return VaultException(.authFailed, "authentication failed")
    case errSecItemNotFound:
      return VaultException(.keyNotFound, "vault entry not found")
    case errSecInteractionNotAllowed:
      return VaultException(.authFailed, "authentication UI not allowed now", detail: "InteractionNotAllowed")
    case errSecNotAvailable:
      return VaultException(.deviceNotSecure, "device passcode is not set")
    case errSecDecode where operation == "add":
      // WhenPasscodeSetThisDeviceOnly 在无锁屏设备上写入失败；读路径的 errSecDecode 是数据损坏，归 default
      return VaultException(.deviceNotSecure, "device passcode is not set")
    default:
      return VaultException(.storage, "keychain \(operation) failed", detail: "OSStatus:\(status)")
    }
  }

  private static func policyDetail(_ reason: PolicyRejection) -> String {
    switch reason {
    case .unknownDomain: return "UnknownDomain"
    case .unknownPrimaryType: return "UnknownPrimaryType"
    case .typeMismatch: return "TypeMismatch"
    case .fieldNotAllowed: return "FieldNotAllowed"
    case .builderNotAllowed: return "BuilderNotAllowed"
    case .destinationBlocked: return "DestinationBlocked"
    case .agentNotAllowed: return "AgentNotAllowed"
    case .crossTier: return "CrossTier"
    case .unknownChain: return "UnknownChain"
    case .unknownTarget: return "UnknownTarget"
    case .unknownSelector: return "UnknownSelector"
    case .unboundedApproval: return "UnboundedApproval"
    case .valueNotAllowed: return "ValueNotAllowed"
    case .gasNotAllowed: return "GasNotAllowed"
    case .malformedCalldata: return "MalformedCalldata"
    case .reservedForIntent: return "ReservedForIntent"
    case .loginNotAllowed: return "LoginNotAllowed"
    case .loginExpired: return "LoginExpired"
    }
  }
}
