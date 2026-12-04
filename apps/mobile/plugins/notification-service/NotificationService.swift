import CryptoKit
import Foundation
import Security
import UserNotifications

// Sigo 的 Notification Service Extension：推送只带占位文案和密封内容（AES-256-GCM，iv | 密文 | tag），
// 这里在显示前用 App 存在共享钥匙串里的密钥解密，换成问题原文和末尾几行。锁屏是否显示正文交给系统的
// 「显示预览」设置。格式与 @sigo/notifications/contract 的 pushContentSchema、pushAlertText 保持一致。

/// 与 App 的 SecureStore 选项一致：keychainService "sigo.push"（SecureStore 追加 ":no-auth"）、
/// 访问组即 App Group。改动要与 apps/mobile/src/push-notifications.ts 同步。
private let keychainService = "sigo.push:no-auth"
private let keychainGroup = "group.sh.sigo.app"
private let unreadableTitle = "Sigo"
private let unreadableBody =
  "Unable to decrypt this notification. Open Sigo to re-enable notifications."

struct PushContent: Decodable {
  let deliveryId: String
  let state: String
  let title: String
  let message: String?
  let tail: [String]
  let thread: String
}

final class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var bestAttempt: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    bestAttempt = content
    guard let envelope = Self.envelope(in: content.userInfo) else {
      // 不是 Sigo 的密封提醒，原样显示。
      contentHandler(content)
      return
    }
    if let push = Self.open(envelope) {
      content.title = push.title.isEmpty ? unreadableTitle : push.title
      content.body = Self.body(of: push)
      content.threadIdentifier = push.thread
      // 只有仍在等你处理的提醒带按键；「已在别处处理」替换原通知时去掉按键。
      if push.state != "blocked" { content.categoryIdentifier = "" }
      if #available(iOS 15.0, *) {
        switch push.state {
        case "blocked": content.interruptionLevel = .timeSensitive
        case "done", "handled": content.interruptionLevel = .passive
        default: content.interruptionLevel = .active
        }
      }
    } else {
      content.title = unreadableTitle
      content.body = unreadableBody
    }
    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {
    // 没来得及解密：显示明确提示，而不是占位文案。
    if let contentHandler, let bestAttempt {
      bestAttempt.title = unreadableTitle
      bestAttempt.body = unreadableBody
      contentHandler(bestAttempt)
    }
  }

  /// Expo 把推送的 data 放在 userInfo["body"]（也兼容 "data"），可能是字典或 JSON 字符串。
  static func envelope(in userInfo: [AnyHashable: Any]) -> (registration: String, sealed: String)? {
    for key in ["body", "data"] {
      var value = userInfo[key]
      if let text = value as? String, let data = text.data(using: .utf8) {
        value = try? JSONSerialization.jsonObject(with: data)
      }
      if let object = value as? [String: Any],
        let registration = object["registration"] as? String,
        let sealed = object["sealed"] as? String
      {
        return (registration, sealed)
      }
    }
    return nil
  }

  private static func key(for registration: String) -> SymmetricKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: Data("sigo.push-key.\(registration)".utf8),
      kSecAttrAccessGroup as String: keychainGroup,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let stored = item as? Data,
      let encoded = String(data: stored, encoding: .utf8),
      let raw = Data(base64Encoded: encoded),
      raw.count == 32
    else { return nil }
    return SymmetricKey(data: raw)
  }

  private static func open(_ envelope: (registration: String, sealed: String)) -> PushContent? {
    guard let key = key(for: envelope.registration) else { return nil }
    return open(envelope, with: key)
  }

  static func open(_ envelope: (registration: String, sealed: String), with key: SymmetricKey)
    -> PushContent?
  {
    guard let combined = Data(base64Encoded: envelope.sealed),
      let box = try? AES.GCM.SealedBox(combined: combined),
      let plaintext = try? AES.GCM.open(
        box, using: key, authenticating: Data("Sigo push v1\n\(envelope.registration)".utf8))
    else { return nil }
    return try? JSONDecoder().decode(PushContent.self, from: plaintext)
  }

  static func body(of push: PushContent) -> String {
    let labels = [
      "blocked": "Needs you", "error": "Error", "done": "Done", "handled": "Handled elsewhere",
    ]
    if push.state == "handled" { return labels["handled"]! }
    let message = push.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let headline = message.isEmpty ? (labels[push.state] ?? "") : message
    return ([headline] + push.tail).joined(separator: "\n")
  }
}
