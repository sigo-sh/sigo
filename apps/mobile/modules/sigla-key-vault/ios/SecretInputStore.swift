import Foundation

// 原生秘密输入暂存：助记词 / 私钥由原生输入 view 收进这里，JS 只拿一个不透明句柄去调 importMnemonic / importPrivateKey。
// 句柄单次有效（取即删）、5 分钟过期；秘密以 `Data` 存，取走或过期即清零。
// 原生输入 view = `SecretInputView`（SIGLA-1485）；Debug 包另有 `debugStageSecretInput` 供自检页注入公开测试向量。
final class SecretInputStore: @unchecked Sendable {
  enum Kind: String {
    case mnemonic
    case privateKey
    /// 云备份密码（SIGLA-1486，`PasswordInputView`）：**借用**语义（ADR-0181）——封装 / 校验 / 打开都不消耗它，
    /// 一次输入可驱动多个钱包的重封 / 恢复；持有者用 `discard` 释放，否则 5 分钟过期。从不过桥。
    case backupPassword
  }

  static let shared = SecretInputStore()
  private static let ttl: TimeInterval = 300

  private struct Entry {
    let kind: Kind
    var secret: Data
    let expiresAt: Date
  }

  private var entries: [String: Entry] = [:]
  private let lock = NSLock()

  func stage(_ kind: Kind, secret: Data) -> String {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    let handle = UUID().uuidString
    entries[handle] = Entry(kind: kind, secret: secret, expiresAt: Date().addingTimeInterval(Self.ttl))
    return handle
  }

  /// 取走并删除。句柄不存在 / 过期 / 种类不符一律 `ERR_VAULT_INPUT_NOT_FOUND`（不区分，免得句柄被枚举）。
  func take(_ handle: String, kind: Kind) throws -> Data {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    guard var entry = entries.removeValue(forKey: handle) else {
      throw VaultException(.inputNotFound, "secret input handle not found")
    }
    guard entry.kind == kind else {
      entry.secret.wipe()
      throw VaultException(.inputNotFound, "secret input handle not found")
    }
    return entry.secret
  }

  /// 借用：返回一份拷贝、句柄仍留在暂存里（调用方清零自己那份拷贝）。校验同 `take`：不存在 / 过期 / 种类不符一律 `ERR_VAULT_INPUT_NOT_FOUND`。
  func borrow(_ handle: String, kind: Kind) throws -> Data {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    guard let entry = entries[handle], entry.kind == kind else {
      throw VaultException(.inputNotFound, "secret input handle not found")
    }
    return Data(entry.secret)
  }

  /// 释放句柄并清零。不存在不算错。
  func discard(_ handle: String) {
    lock.lock()
    defer { lock.unlock() }
    var removed = entries.removeValue(forKey: handle)
    removed?.secret.wipe()
  }

  private func purgeExpired() {
    let now = Date()
    for (handle, entry) in entries where entry.expiresAt < now {
      var expired = entries.removeValue(forKey: handle)
      expired?.secret.wipe()
    }
  }
}
