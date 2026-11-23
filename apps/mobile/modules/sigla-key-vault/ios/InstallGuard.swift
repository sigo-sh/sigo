import ExpoModulesCore
import Foundation
import LocalAuthentication
import os
import Security

// 卸载重装 = 新设备（SIGLA-1486，ADR-0177）：iOS 卸载 App 不删 Keychain 条目，重装后旧金库条目（seed、确认档 / 静默档
// key）与第三方 SDK 的会话（Privy 等）原样还在——捡到旧手机的人装一次 App 就能接着用。首启检测沙箱里的安装标记：
// 没有 ⇒ 这是一次全新安装 ⇒ 清空本 App 能看到的**全部** Keychain 条目，再写标记。
// - 标记放 UserDefaults：随沙箱一起被卸载删除；随加密备份恢复到同一台设备时一起回来（此时 ThisDeviceOnly 条目也回来，
//   不该清）；恢复到新设备时 ThisDeviceOnly 条目本就不迁移，无残留可清。
// - 升级不算新装：没有标记、但沙箱里已有本 App 跑过的痕迹（UserDefaults 持久域非空 / Documents、Application Support
//   非空）⇒ 是从没有本守卫的旧版本升级上来的，只补写标记、不清（否则一次升级就把用户的钱包清掉）。
// - 时机：`willFinishLaunching`，早于 RN 启动与任何 JS / SDK 读 Keychain。
// - 不区分条目归属：不设 kSecAttrAccessGroup 的 SecItemDelete 作用于本 App 有权访问的全部 access group——本 App
//   entitlements 没有 keychain-access-groups / App Group，即只有自己的默认 group，碰不到别的 App。将来若开共享 group，
//   这里要改成显式按 group 删（否则会清掉同 team 其他 App 共享的条目）。
// - 只记条数（不记条目名）进系统日志，供自检 / QA 取证。
enum InstallGuard {
  static let markerKey = "pro.sigla.keyvault.installMarker.v1"
  private static let log = Logger(subsystem: "pro.sigla.keyvault", category: "install-guard")
  private static let classes: [CFString] = [
    kSecClassGenericPassword, kSecClassInternetPassword, kSecClassKey, kSecClassCertificate, kSecClassIdentity,
  ]

  static func run(defaults: UserDefaults = .standard) {
    guard defaults.object(forKey: markerKey) == nil else { return }
    if sandboxHasPriorData(defaults: defaults) {
      defaults.set(Date().timeIntervalSince1970, forKey: markerKey)
      log.notice("upgrade without install marker: keychain kept")
      return
    }
    let wiped = wipeKeychain()
    defaults.set(Date().timeIntervalSince1970, forKey: markerKey)
    log.notice("fresh install: wiped \(wiped, privacy: .public) keychain items")
  }

  /// 沙箱是否已被本 App 用过：全新安装时三处都是空的。
  private static func sandboxHasPriorData(defaults: UserDefaults) -> Bool {
    if let bundleId = Bundle.main.bundleIdentifier, let domain = defaults.persistentDomain(forName: bundleId),
      !domain.isEmpty
    {
      return true
    }
    let files = FileManager.default
    for directory in [FileManager.SearchPathDirectory.documentDirectory, .applicationSupportDirectory] {
      guard let url = files.urls(for: directory, in: .userDomainMask).first,
        let entries = try? files.contentsOfDirectory(atPath: url.path)
      else { continue }
      if !entries.isEmpty { return true }
    }
    return false
  }

  /// 清空本 App 默认 access group 下的全部条目，返回清掉的条数。
  @discardableResult
  static func wipeKeychain() -> Int {
    var total = 0
    for itemClass in classes {
      total += count(itemClass)
      // SynchronizableAny：连第三方 SDK 写的可同步条目一起清（默认查询只命中不可同步的）
      SecItemDelete(
        [kSecClass as String: itemClass, kSecAttrSynchronizable as String: kSecAttrSynchronizableAny] as CFDictionary)
    }
    return total
  }

  private static func count(_ itemClass: CFString) -> Int {
    let context = LAContext()
    context.interactionNotAllowed = true
    let query: [String: Any] = [
      kSecClass as String: itemClass,
      kSecAttrSynchronizable as String: kSecAttrSynchronizableAny,
      kSecReturnAttributes as String: true,
      kSecMatchLimit as String: kSecMatchLimitAll,
      kSecUseAuthenticationContext as String: context,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return 0 }
    return (result as? [[String: Any]])?.count ?? 0
  }
}

/// 经 expo-module.config.json 的 `appDelegateSubscribers` 注册。
public class InstallGuardAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    InstallGuard.run()
    return true
  }
}
