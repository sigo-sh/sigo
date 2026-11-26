import ActivityKit
import ExpoModulesCore
import Foundation

// 锁屏实时活动（ADR-0007、SIGO-82）：实时活动由服务端网关经 APNs push-to-start 启动和更新，
// App 这边只做三件事：把 push-to-start token 和每个实时活动的更新 token 交给 JS（再登记到服务），
// 实时活动结束时告诉 JS，以及把展示密钥写进 App Group 文件给 Widget Extension 解密最前一条。
// Widget 渲染时读不到钥匙串（SIGO-73 真机：-25291），所以展示密钥只能放 App Group 文件。

private let appGroup = "group.sh.sigo.app"
/// 与 plugins/live-activity/SigoLiveActivityWidget.swift 读的文件名一致。
private let keyFile = "live-activity-key.json"

internal final class LiveActivityException: GenericException<String> {
  override var reason: String {
    "Live activity operation failed: \(param)"
  }
}

private func hex(_ data: Data) -> String {
  data.map { String(format: "%02x", $0) }.joined()
}

public final class LiveActivityModule: Module {
  private var observing = false
  private var tasks: [Task<Void, Never>] = []
  /// 已在观察更新 token 的实时活动，避免 activityUpdates 与 activities 重复订阅。
  private var watched = Set<String>()

  public func definition() -> ModuleDefinition {
    Name("SigoLiveActivity")

    Events("onPushToStartToken", "onActivityToken", "onActivityEnded")

    /// push-to-start 需要 iOS 17.2；用户在设置里关掉实时活动时也不支持。
    Function("isSupported") { () -> Bool in
      guard #available(iOS 17.2, *) else { return false }
      return ActivityAuthorizationInfo().areActivitiesEnabled
    }

    /// 这次构建签名里的 aps-environment：token 只在对应的 APNs 主机有效。
    Function("apnsEnvironment") { () -> String in
      Self.apnsEnvironment()
    }

    /// 把展示密钥写进 App Group 文件（首次解锁后可读），Widget 锁屏时也能解密。
    AsyncFunction("writeDisplayKey") { (installation: String, key: String) in
      guard let raw = Data(base64Encoded: key), raw.count == 32 else {
        throw LiveActivityException("invalid key")
      }
      guard
        let container = FileManager.default.containerURL(
          forSecurityApplicationGroupIdentifier: appGroup)
      else { throw LiveActivityException("missing app group") }
      let data = try JSONSerialization.data(withJSONObject: [
        "installation": installation, "key": key,
      ])
      try data.write(
        to: container.appendingPathComponent(keyFile),
        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// 当前的 push-to-start token（十六进制）；系统还没签发时为 nil。
    Function("pushToStartToken") { () -> String? in
      guard #available(iOS 17.2, *) else { return nil }
      return Activity<SigoActivityAttributes>.pushToStartToken.map(hex)
    }

    /// 开始观察 token 与实时活动生命周期；重复调用不会重复观察。
    /// 不能叫 startObserving：那是 Expo 事件机制保留的名字，addListener 会带着事件名调用它。
    Function("observeTokens") {
      self.observeTokens()
    }

    /// 立即结束本机所有 Sigo 实时活动：网关那边已结束或计数已归零，但没有更新 token 发不了 end 时由 App 收尾。
    AsyncFunction("endActivities") { () async in
      guard #available(iOS 17.2, *) else { return }
      for activity in Activity<SigoActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }

    OnDestroy {
      self.tasks.forEach { $0.cancel() }
    }
  }

  private func observeTokens() {
    guard #available(iOS 17.2, *), !observing else { return }
    observing = true
    tasks.append(
      Task { [weak self] in
        for await token in Activity<SigoActivityAttributes>.pushToStartTokenUpdates {
          self?.sendEvent("onPushToStartToken", ["token": hex(token)])
        }
      })
    tasks.append(
      Task { [weak self] in
        for activity in Activity<SigoActivityAttributes>.activities { self?.watch(activity) }
        for await activity in Activity<SigoActivityAttributes>.activityUpdates {
          self?.watch(activity)
        }
      })
  }

  @available(iOS 17.2, *)
  private func watch(_ activity: Activity<SigoActivityAttributes>) {
    guard !watched.contains(activity.id) else { return }
    watched.insert(activity.id)
    tasks.append(
      Task { [weak self] in
        for await token in activity.pushTokenUpdates {
          self?.sendEvent("onActivityToken", ["token": hex(token), "id": activity.id])
        }
      })
    tasks.append(
      Task { [weak self] in
        for await state in activity.activityStateUpdates
        where state == .ended || state == .dismissed {
          self?.sendEvent("onActivityEnded", ["id": activity.id])
          return
        }
      })
  }

  /// 从描述文件读 aps-environment：development 是 sandbox；没有描述文件（App Store / TestFlight）是 production。
  static func apnsEnvironment() -> String {
    #if targetEnvironment(simulator)
      return "sandbox"
    #else
      guard
        let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
        let contents = try? String(contentsOfFile: path, encoding: .isoLatin1),
        let keyRange = contents.range(of: "<key>aps-environment</key>"),
        let open = contents.range(of: "<string>", range: keyRange.upperBound..<contents.endIndex),
        let close = contents.range(of: "</string>", range: open.upperBound..<contents.endIndex)
      else { return "production" }
      return contents[open.upperBound..<close.lowerBound] == "development" ? "sandbox" : "production"
    #endif
  }
}
