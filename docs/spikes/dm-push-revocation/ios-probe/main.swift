// SIGLA-2142 spike 探针（不进产品）：验证 iOS 上「撤销已显示通知 + 校准角标」的原生能力。
// 用法：simctl launch <udid> pro.sigla.spike.dmpush --action dump|remove|badge|dismissall|schedule ...
// 结果写到 App 沙盒 Documents/probe.json；后台静默推送到达时写 Documents/background.log。
import UIKit
import UserNotifications

private let actionKey = "action"

final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let window = UIWindow(frame: UIScreen.main.bounds)
    let controller = UIViewController()
    controller.view.backgroundColor = .systemBackground
    let label = UILabel()
    label.numberOfLines = 0
    label.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
    label.translatesAutoresizingMaskIntoConstraints = false
    controller.view.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor, constant: 16),
      label.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor, constant: -16),
      label.topAnchor.constraint(equalTo: controller.view.safeAreaLayoutGuide.topAnchor, constant: 16),
    ])
    window.rootViewController = controller
    window.makeKeyAndVisible()
    self.window = window

    let center = UNUserNotificationCenter.current()
    center.delegate = self
    // --auth-alert-only 复现 apps/mobile 现状（allowBadge: false）：验证不申请 badge 时 setBadgeCount 的结果。
    let options: UNAuthorizationOptions =
      ProcessInfo.processInfo.arguments.contains("--auth-alert-only") ? [.alert, .sound] : [.alert, .sound, .badge]
    center.requestAuthorization(options: options) { granted, error in
      self.appendBackgroundLog("authorization granted=\(granted) error=\(String(describing: error))")
      center.getNotificationSettings { settings in
        self.appendBackgroundLog(
          "settings alert=\(settings.alertSetting.rawValue) badge=\(settings.badgeSetting.rawValue) sound=\(settings.soundSetting.rawValue) authorization=\(settings.authorizationStatus.rawValue)"
        )
      }
      DispatchQueue.main.async {
        label.text = "authorized=\(granted)\nlaunch args=\(ProcessInfo.processInfo.arguments)"
        self.runLaunchAction(center: center)
      }
    }
    application.registerForRemoteNotifications()
    return true
  }

  func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    appendBackgroundLog("remote token=\(deviceToken.map { String(format: "%02x", $0) }.joined())")
  }

  func application(
    _ application: UIApplication,
    didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    appendBackgroundLog("remote registration failed=\(error)")
  }

  /// 静默推送（content-available=1）在后台 / 被系统挂起时由这里处理。
  func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    appendBackgroundLog("background push userInfo=\(userInfo)")
    let center = UNUserNotificationCenter.current()
    let action = userInfo[actionKey] as? String
    if action == "remove" {
      let conversation = userInfo["conversationId"] as? String ?? ""
      let badge = userInfo["badge"] as? Int
      removeDelivered(center: center, conversation: conversation, badge: badge) { result in
        self.appendBackgroundLog("background remove result=\(result)")
        completionHandler(.newData)
      }
      return
    }
    completionHandler(.noData)
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound, .badge])
  }

  private func runLaunchAction(center: UNUserNotificationCenter) {
    let args = ProcessInfo.processInfo.arguments
    guard let index = args.firstIndex(of: "--action"), index + 1 < args.count else {
      writeResult(["action": "none"])
      return
    }
    let action = args[index + 1]
    let rest = Array(args.dropFirst(index + 2))
    switch action {
    case "settings":
      center.getNotificationSettings { settings in
        self.writeResult([
          "action": "settings",
          "alert": settings.alertSetting.rawValue,
          "badge": settings.badgeSetting.rawValue,
          "sound": settings.soundSetting.rawValue,
          "authorization": settings.authorizationStatus.rawValue,
          "alertStyle": settings.alertStyle.rawValue,
        ])
      }
    case "dump":
      center.getDeliveredNotifications { delivered in
        center.getPendingNotificationRequests { pending in
          self.writeResult([
            "action": "dump",
            "delivered": delivered.map { self.describe($0) },
            "pending": pending.map { self.describe($0) },
          ])
        }
      }
    case "remove":
      let conversation = rest.first ?? ""
      let badge = rest.count > 1 ? Int(rest[1]) : nil
      removeDelivered(center: center, conversation: conversation, badge: badge) { result in
        self.writeResult([
          "action": "remove",
          "conversation": conversation,
          "badge": badge ?? -1,
          "result": result,
        ])
      }
    case "badge":
      let value = Int(rest.first ?? "0") ?? 0
      center.setBadgeCount(value) { error in
        self.writeResult([
          "action": "badge",
          "value": value,
          "error": String(describing: error),
        ])
      }
    case "dismissall":
      center.removeAllDeliveredNotifications()
      center.setBadgeCount(0) { error in
        self.writeResult(["action": "dismissall", "error": String(describing: error)])
      }
    case "schedule":
      let conversation = rest.first ?? "dm_probe"
      let content = UNMutableNotificationContent()
      content.title = "Probe"
      content.body = "message in \(conversation)"
      content.threadIdentifier = conversation
      content.userInfo = ["conversationId": conversation]
      let request = UNNotificationRequest(
        identifier: UUID().uuidString,
        content: content,
        trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false)
      )
      center.add(request) { error in
        self.writeResult(["action": "schedule", "conversation": conversation, "error": String(describing: error)])
      }
    default:
      writeResult(["action": "unknown", "value": action])
    }
  }

  private func removeDelivered(
    center: UNUserNotificationCenter,
    conversation: String,
    badge: Int?,
    completion: @escaping ([String]) -> Void
  ) {
    center.getDeliveredNotifications { delivered in
      let ids = delivered
        .filter { item in
          let dataConversation = item.request.content.userInfo["conversationId"] as? String
          return dataConversation == conversation || item.request.content.threadIdentifier == conversation
        }
        .map { $0.request.identifier }
      center.removeDeliveredNotifications(withIdentifiers: ids)
      guard let badge else {
        completion(ids)
        return
      }
      center.setBadgeCount(badge) { _ in completion(ids) }
    }
  }

  private func describe(_ item: UNNotification) -> [String: Any] {
    [
      "identifier": item.request.identifier,
      "thread": item.request.content.threadIdentifier,
      "title": item.request.content.title,
      "body": item.request.content.body,
      "badge": item.request.content.badge?.intValue ?? -1,
      "userInfo": item.request.content.userInfo.reduce(into: [String: String]()) { result, pair in
        result["\(pair.key)"] = "\(pair.value)"
      },
    ]
  }

  private func describe(_ item: UNNotificationRequest) -> [String: Any] {
    [
      "identifier": item.identifier,
      "thread": item.content.threadIdentifier,
      "title": item.content.title,
      "body": item.content.body,
      "badge": item.content.badge?.intValue ?? -1,
    ]
  }

  private func writeResult(_ value: [String: Any]) {
    guard
      let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
      let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys])
    else { return }
    try? data.write(to: directory.appendingPathComponent("probe.json"))
  }

  private func appendBackgroundLog(_ line: String) {
    guard let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    else { return }
    let url = directory.appendingPathComponent("background.log")
    let text = "\(Date().ISO8601Format()) \(line)\n"
    if let handle = try? FileHandle(forWritingTo: url) {
      handle.seekToEndOfFile()
      handle.write(text.data(using: .utf8)!)
      try? handle.close()
    } else {
      try? text.write(to: url, atomically: true, encoding: .utf8)
    }
  }
}

UIApplicationMain(
  CommandLine.argc,
  CommandLine.unsafeArgv,
  nil,
  NSStringFromClass(AppDelegate.self)
)
