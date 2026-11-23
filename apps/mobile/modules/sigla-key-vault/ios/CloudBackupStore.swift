import Foundation

// 云备份文件的落点（ADR-0183）：按条目分文件，iCloud last-writer-wins 下两台设备各写各的、互不覆盖——
// - 密钥文件 `backup-keys.siglabackup`（两把私钥经备份密码封装；只在开开关 / 改密码 / 重置时写）；
// - 每个本地钱包两个：秘密文件 `<vaultId>.secret.siglabackup` + 元数据文件 `<vaultId>.wallet.siglabackup`；
// 内容是 Rust 封好的 JSON，这里只搬字节、不解析；文件名由明文头（`vaultId` + 种类）决定，读回时头与文件名对不上的不认。
// - 生产：iCloud ubiquity container（`iCloud.<bundle id>`，由 config plugin 写进 entitlements 与 Info.plist 的
//   `SiglaICloudContainer`，两处同源）。不声明 NSUbiquitousContainers ⇒ 不进「文件」App，
//   用户在「设置 → iCloud → 管理储存空间」可见可删。
// - Debug 模拟器且无 iCloud 账户：模拟器级共享目录（`SIMULATOR_SHARED_RESOURCES_DIRECTORY` 下，卸载 App 不删）
//   充当云端，只为在模拟器上走通「备份 → 卸载重装 → 恢复」。Release 包里这条分支物理不存在。
protocol CloudBackupStore {
  /// 上报给 JS 的落点名：`icloud` / `googleDrive` / `debugSimulator`。
  var provider: String { get }
  /// 当前全部备份文件名 → 取文件的句柄（不下载内容）。
  func listFiles() throws -> [String]
  func read(_ name: String) throws -> Data
  func write(_ name: String, data: Data) throws
  /// 删一个备份文件；不存在不算错。
  func delete(_ name: String) throws
}

enum CloudBackupFiles {
  static let suffix = ".siglabackup"
  static let keyFile = "backup-keys" + suffix

  static func secret(vaultId: String) -> String { vaultId.lowercased() + ".secret" + suffix }
  static func walletMetadata(vaultId: String) -> String { vaultId.lowercased() + ".wallet" + suffix }

  /// 条目应落的文件名（按明文头）。
  static func name(of info: BackupEntryInfo) -> String {
    switch info.kind {
    case .seed, .importedKey: return secret(vaultId: info.vaultId)
    case .walletMetadata: return walletMetadata(vaultId: info.vaultId)
    }
  }

  /// 没装 / 没登录 iCloud 时选落点：有 iCloud 用 iCloud；Debug 模拟器退到共享目录；否则报不可用。
  static func resolveStore() throws -> CloudBackupStore {
    switch ICloudBackupStore.availability() {
    case .available(let store): return store
    case .unavailable(let reason):
      #if DEBUG && targetEnvironment(simulator)
        if let store = DebugSimulatorBackupStore() { return store }
      #endif
      throw VaultException(.cloudUnavailable, "cloud backup is not available", detail: reason)
    }
  }
}

final class ICloudBackupStore: CloudBackupStore {
  static var containerIdentifier: String? {
    Bundle.main.object(forInfoDictionaryKey: "SiglaICloudContainer") as? String
  }
  /// 占位文件下载的最长等待：备份文件只有几百字节，超时多半是离线。
  private static let downloadTimeout: TimeInterval = 30

  enum Availability {
    case available(ICloudBackupStore)
    /// `NoAccount`（没登录 iCloud / 关了 iCloud Drive）· `Unsupported`（容器没配置 / 拿不到）
    case unavailable(String)
  }

  let provider = "icloud"
  private let directory: URL

  private init(directory: URL) {
    self.directory = directory
  }

  /// `url(forUbiquityContainerIdentifier:)` 首次调用会阻塞到容器就绪，调用方都在后台队列。
  static func availability() -> Availability {
    let files = FileManager.default
    guard files.ubiquityIdentityToken != nil else { return .unavailable("NoAccount") }
    guard let container = containerIdentifier,
      let root = files.url(forUbiquityContainerIdentifier: container)
    else {
      return .unavailable("Unsupported")
    }
    let directory = root.appendingPathComponent("Backups", isDirectory: true)
    do {
      try files.createDirectory(at: directory, withIntermediateDirectories: true)
    } catch {
      return .unavailable("Unsupported")
    }
    return .available(ICloudBackupStore(directory: directory))
  }

  func listFiles() throws -> [String] {
    let entries: [String]
    do {
      entries = try FileManager.default.contentsOfDirectory(atPath: directory.path)
    } catch {
      throw VaultException(.cloudIo, "cannot list cloud backups", detail: "List")
    }
    // iOS 16 及更早：没下载的文件是 `.<name>.icloud` 占位；iOS 17 起是同名的无数据文件
    return Set(entries.compactMap(Self.backupName)).sorted()
  }

  func read(_ name: String) throws -> Data {
    let url = directory.appendingPathComponent(name)
    try ensureDownloaded(url)
    var result: Result<Data, Error> = .failure(VaultException(.cloudIo, "cannot read cloud backup", detail: "Read"))
    var coordinationError: NSError?
    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { readURL in
      result = Result { try Data(contentsOf: readURL) }
    }
    if coordinationError != nil { throw VaultException(.cloudIo, "cannot read cloud backup", detail: "Read") }
    do {
      return try result.get()
    } catch {
      throw VaultException(.cloudIo, "cannot read cloud backup", detail: "Read")
    }
  }

  func write(_ name: String, data: Data) throws {
    let url = directory.appendingPathComponent(name)
    var failure: Error?
    var coordinationError: NSError?
    NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordinationError) {
      writeURL in
      do { try data.write(to: writeURL, options: .atomic) } catch { failure = error }
    }
    if coordinationError != nil || failure != nil {
      throw VaultException(.cloudIo, "cannot write cloud backup", detail: "Write")
    }
  }

  func delete(_ name: String) throws {
    let url = directory.appendingPathComponent(name)
    let files = FileManager.default
    // 没下载的文件在 iOS 16 及更早是 `.<name>.icloud` 占位：两种形态都清掉
    let placeholder = directory.appendingPathComponent(".\(name).icloud")
    var failure: Error?
    var coordinationError: NSError?
    for target in [url, placeholder] where files.fileExists(atPath: target.path) {
      NSFileCoordinator().coordinate(writingItemAt: target, options: .forDeleting, error: &coordinationError) {
        deleteURL in
        do { try files.removeItem(at: deleteURL) } catch { failure = error }
      }
    }
    if coordinationError != nil || failure != nil {
      throw VaultException(.cloudIo, "cannot delete cloud backup", detail: "Delete")
    }
  }

  private static func backupName(_ entry: String) -> String? {
    var name = entry
    if name.hasPrefix("."), name.hasSuffix(".icloud") {
      name = String(name.dropFirst().dropLast(".icloud".count))
    }
    return name.hasSuffix(CloudBackupFiles.suffix) ? name : nil
  }

  private func ensureDownloaded(_ url: URL) throws {
    let files = FileManager.default
    let placeholder = directory.appendingPathComponent(".\(url.lastPathComponent).icloud")
    guard files.fileExists(atPath: url.path) || files.fileExists(atPath: placeholder.path) else {
      throw VaultException(.backupNotFound, "cloud backup not found")
    }
    if Self.isCurrent(url) { return }
    do {
      try files.startDownloadingUbiquitousItem(at: url)
    } catch {
      throw VaultException(.cloudIo, "cannot download cloud backup", detail: "Download")
    }
    let deadline = Date().addingTimeInterval(Self.downloadTimeout)
    while Date() < deadline {
      if Self.isCurrent(url) { return }
      Thread.sleep(forTimeInterval: 0.25)
    }
    throw VaultException(.cloudIo, "cloud backup download timed out", detail: "Download")
  }

  private static func isCurrent(_ url: URL) -> Bool {
    var url = url
    url.removeAllCachedResourceValues()
    let status = try? url.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]).ubiquitousItemDownloadingStatus
    return status == .current || (status == nil && FileManager.default.fileExists(atPath: url.path))
  }
}

#if DEBUG && targetEnvironment(simulator)
  /// Debug 模拟器专用的「云端」：模拟器设备级共享目录，App 卸载不删、换一台模拟器即为另一个「账户」。
  /// 在主机上的位置：`~/Library/Developer/CoreSimulator/Devices/<UDID>/data/SiglaDebugCloud/`。
  final class DebugSimulatorBackupStore: CloudBackupStore {
    let provider = "debugSimulator"
    private let directory: URL

    init?() {
      guard let shared = ProcessInfo.processInfo.environment["SIMULATOR_SHARED_RESOURCES_DIRECTORY"] else {
        return nil
      }
      directory = URL(fileURLWithPath: shared, isDirectory: true).appendingPathComponent(
        "SiglaDebugCloud", isDirectory: true)
      do {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      } catch {
        return nil
      }
    }

    func listFiles() throws -> [String] {
      do {
        return try FileManager.default.contentsOfDirectory(atPath: directory.path)
          .filter { $0.hasSuffix(CloudBackupFiles.suffix) }.sorted()
      } catch {
        throw VaultException(.cloudIo, "cannot list cloud backups", detail: "List")
      }
    }

    func read(_ name: String) throws -> Data {
      let url = directory.appendingPathComponent(name)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw VaultException(.backupNotFound, "cloud backup not found")
      }
      do {
        return try Data(contentsOf: url)
      } catch {
        throw VaultException(.cloudIo, "cannot read cloud backup", detail: "Read")
      }
    }

    func write(_ name: String, data: Data) throws {
      do {
        try data.write(to: directory.appendingPathComponent(name), options: .atomic)
      } catch {
        throw VaultException(.cloudIo, "cannot write cloud backup", detail: "Write")
      }
    }

    func delete(_ name: String) throws {
      let url = directory.appendingPathComponent(name)
      guard FileManager.default.fileExists(atPath: url.path) else { return }
      do {
        try FileManager.default.removeItem(at: url)
      } catch {
        throw VaultException(.cloudIo, "cannot delete cloud backup", detail: "Delete")
      }
    }
  }
#endif
