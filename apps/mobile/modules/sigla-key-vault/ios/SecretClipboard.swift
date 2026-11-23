import UIKit
import UniformTypeIdentifiers

// 导出私钥的剪贴板写入（ADR-0213）：只在原生侧取秘密、只写本机剪贴板、60 秒后由系统清除。
// `.localOnly` 不进 Universal Clipboard；`.expirationDate` 由系统到期清除，App 被杀也生效。
enum SecretClipboard {
  static let lifetime: TimeInterval = 60

  /// 只认私钥会话（`privateKeyHex` 对助记词会话抛 `ERR_VAULT_POLICY_REJECTED`）。
  static func copyPrivateKey(sessionId: String) throws {
    let hex = try BackupSessionStore.shared.privateKeyHex(sessionId)
    UIPasteboard.general.setItems(
      [[UTType.utf8PlainText.identifier: hex]],
      options: [
        .localOnly: true,
        .expirationDate: Date().addingTimeInterval(lifetime),
      ])
  }
}
