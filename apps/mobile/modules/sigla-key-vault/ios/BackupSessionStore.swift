import Foundation

// 手抄备份会话（SIGLA-1483）：一次 user presence 换一段有限时长的「秘密展示 + 抽查校验」——秘密读出后只住在这里，
// 原生展示 / 校验 view 凭不透明会话 id 取「格」，JS 只拿 id 与格数。
// 两种秘密（SIGLA-1485）：助记词熵（一格一个词）· 一把确认档私钥（64 位十六进制切 16 格、每格 4 位——导入私钥的手抄备份
// 与单账户私钥导出），展示 / 校验 view 不分种类。
// 会话 10 分钟过期、`end` 即清零；进程被杀即消失（不落盘）。格 `[String]` 现算现用，
// Swift String 无法可靠清零，故只在 view 渲染时短暂存在，不缓存。
final class BackupSessionStore: @unchecked Sendable {
  enum Secret {
    case entropy
    case privateKey
  }

  static let shared = BackupSessionStore()
  private static let ttl: TimeInterval = 600
  /// 私钥每格的十六进制位数：16 格 × 4 位，与助记词格同一套两列版式。
  static let privateKeyGroupSize = 4

  private struct Entry {
    let kind: Secret
    var secret: Data
    let expiresAt: Date
  }

  private var entries: [String: Entry] = [:]
  private let lock = NSLock()

  func begin(_ kind: Secret, secret: Data) -> String {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    let id = UUID().uuidString
    entries[id] = Entry(kind: kind, secret: secret, expiresAt: Date().addingTimeInterval(Self.ttl))
    return id
  }

  /// 会话里的格（助记词词 / 私钥十六进制分组）。会话不存在 / 过期一律 `ERR_VAULT_INPUT_NOT_FOUND`（不区分）。
  func words(_ id: String) throws -> [String] {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    guard let entry = entries[id] else {
      throw VaultException(.inputNotFound, "backup session not found", detail: "BackupSession")
    }
    switch entry.kind {
    case .entropy:
      return try mnemonicWords(entropy: entry.secret)
    case .privateKey:
      let digits = Array(entry.secret.map { String(format: "%02x", $0) }.joined())
      return stride(from: 0, to: digits.count, by: Self.privateKeyGroupSize).map {
        String(digits[$0..<min($0 + Self.privateKeyGroupSize, digits.count)])
      }
    }
  }

  /// 私钥会话的整串 `0x` + 小写十六进制（导出页单块展示与复制，ADR-0213）。助记词会话一律拒——复制助记词在结构上做不到。
  func privateKeyHex(_ id: String) throws -> String {
    lock.lock()
    defer { lock.unlock() }
    purgeExpired()
    guard let entry = entries[id] else {
      throw VaultException(.inputNotFound, "backup session not found", detail: "BackupSession")
    }
    guard entry.kind == .privateKey else {
      throw VaultException(.policyRejected, "only private key sessions can be shown as hex", detail: "SessionKind")
    }
    return "0x" + entry.secret.map { String(format: "%02x", $0) }.joined()
  }

  /// 格数（JS 据此算 view 高度与抽查位置）。
  static func cellCount(_ kind: Secret, secretLength: Int) -> Int {
    switch kind {
    case .entropy: return secretLength * 3 / 4
    case .privateKey: return secretLength * 2 / privateKeyGroupSize
    }
  }

  func end(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    var entry = entries.removeValue(forKey: id)
    entry?.secret.wipe()
  }

  private func purgeExpired() {
    let now = Date()
    // 只按 key 收集再取走：迭代变量会多持一份引用，清零时触发写时复制、清不到原缓冲。
    let expiredIds = entries.filter { $0.value.expiresAt < now }.map(\.key)
    for id in expiredIds {
      var expired = entries.removeValue(forKey: id)
      expired?.secret.wipe()
    }
  }
}
