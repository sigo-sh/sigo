import Foundation

// 云备份的本机待上传队列（ADR-0183 决策 3 / 4）：开关开着时新建 / 导入的秘密当场封好、元数据重封后都先落这里，
// 再由 `flushCloudBackupQueue` 搬上云端——上传失败（没登录 iCloud / 空间满 / Drive 离线）留着下次再传，重试不再读秘密、
// 不弹认证。队列里只有 Rust 封好的条目（HPKE 封给钉住的公钥 + 签名），与云端那份同样只有备份密码解得开。
// 落点：App 沙盒 Application Support 下，不进 iCloud Drive、排除出设备备份（换机靠云备份本身，不靠搬队列）。
// 一个云文件一个队列文件：`<云文件名>` = 写入（内容即要上传的字节）· `<云文件名>.remove` = 删除；同一个云文件后排的覆盖先排的。
final class CloudBackupOutbox {
  static let shared = CloudBackupOutbox()

  enum Operation {
    case write(Data)
    case remove
  }

  private static let removalSuffix = ".remove"
  private let lock = NSLock()

  private var directory: URL? {
    guard
      let support = try? FileManager.default.url(
        for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    else { return nil }
    var url = support.appendingPathComponent("SiglaCloudBackupOutbox", isDirectory: true)
    if !FileManager.default.fileExists(atPath: url.path) {
      try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? url.setResourceValues(values)
    }
    return url
  }

  /// 排一个写入（覆盖同一个云文件之前排的写入或删除）。
  func put(_ name: String, data: Data) throws {
    try locked {
      let dir = try requireDirectory()
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(name + Self.removalSuffix))
      do {
        try data.write(to: dir.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      } catch {
        throw VaultException(.storage, "cannot queue cloud backup", detail: "Outbox")
      }
    }
  }

  /// 排一个删除（覆盖同一个云文件之前排的写入）。
  func remove(_ name: String) throws {
    try locked {
      let dir = try requireDirectory()
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
      do {
        try Data().write(
          to: dir.appendingPathComponent(name + Self.removalSuffix),
          options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      } catch {
        throw VaultException(.storage, "cannot queue cloud backup", detail: "Outbox")
      }
    }
  }

  /// 撤掉一个云文件的排队操作（写入或删除）；不存在不算错。
  func drop(_ name: String) {
    locked {
      guard let dir = directory else { return }
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(name + Self.removalSuffix))
    }
  }

  /// 当前队列（按云文件名排序，结果稳定）。认不出 / 读不出的队列文件（中断写入的残片）就地删掉——留着永远传不上去。
  func entries() -> [(name: String, operation: Operation)] {
    locked {
      guard let dir = directory,
        let files = try? FileManager.default.contentsOfDirectory(atPath: dir.path)
      else { return [] }
      return files.sorted().compactMap { file in
        if file.hasSuffix(CloudBackupFiles.suffix + Self.removalSuffix) {
          return (String(file.dropLast(Self.removalSuffix.count)), .remove)
        }
        let url = dir.appendingPathComponent(file)
        guard file.hasSuffix(CloudBackupFiles.suffix), let data = try? Data(contentsOf: url) else {
          try? FileManager.default.removeItem(at: url)
          return nil
        }
        return (file, .write(data))
      }
    }
  }

  /// 一个排队操作已落到云端：出队。期间同一个云文件又被重新排过（内容不同）⇒ 留着那个新的。
  func complete(_ name: String, operation: Operation) {
    locked {
      guard let dir = directory else { return }
      switch operation {
      case .remove:
        try? FileManager.default.removeItem(at: dir.appendingPathComponent(name + Self.removalSuffix))
      case .write(let uploaded):
        let url = dir.appendingPathComponent(name)
        guard (try? Data(contentsOf: url)) == uploaded else { return }
        try? FileManager.default.removeItem(at: url)
      }
    }
  }

  func clear() {
    locked {
      guard let dir = directory else { return }
      try? FileManager.default.removeItem(at: dir)
    }
  }

  private func requireDirectory() throws -> URL {
    guard let dir = directory else {
      throw VaultException(.storage, "cloud backup queue unavailable", detail: "Outbox")
    }
    return dir
  }

  private func locked<T>(_ body: () throws -> T) rethrows -> T {
    lock.lock()
    defer { lock.unlock() }
    return try body()
  }
}
