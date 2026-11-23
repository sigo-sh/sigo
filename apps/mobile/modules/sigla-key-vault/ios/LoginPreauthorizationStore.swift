import Foundation
import LocalAuthentication

// 建号登录预授权的暂存（SIG-232，ADR-0362 §3）：建号确认面换来的 Rust 预授权 + 那一次确认认证过的 `LAContext`，
// 等壳联网取完挑战后凭它签 SIWE（`KeyVaultService.signInWithPreauthorization`），不再弹第二次确认面。
// - 同一时刻至多一张：新签发的顶掉旧的（旧的作废、context invalidate）；
// - 取出即离开暂存，用后 context 一律 invalidate；过了 Rust 预授权有效期（60 s）自动清掉，不让已认证 context 常驻；
// - 「刚新落金库」名单：新建助记词 / 导入写入新秘密时登记那一个 master 地址，`confirmNewAccountSignIn` 只认名单里的、
//   只认一次——被攻破的 JS 不能拿老账户的地址弹「添加账户并登录」确认面去换预授权。
final class LoginPreauthorizationStore: @unchecked Sendable {
  static let shared = LoginPreauthorizationStore()

  /// 新落金库到弹建号确认之间允许的最长时间：新建 / 导入的末步紧接着确认，留足界面往返。
  private static let freshWindow: TimeInterval = 5 * 60

  private let lock = NSLock()
  private var pending: (preauthorization: LoginPreauthorization, context: LAContext)?
  /// 小写地址 → 登记时刻。
  private var fresh: [String: Date] = [:]

  func markFresh(_ address: String) {
    lock.lock()
    defer { lock.unlock() }
    fresh[address.lowercased()] = Date()
  }

  /// 名单里有且未过期 ⇒ 取走（只认一次）。
  func takeFresh(_ address: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let markedAt = fresh.removeValue(forKey: address.lowercased()) else { return false }
    return Date().timeIntervalSince(markedAt) <= Self.freshWindow
  }

  /// 暂存一张新预授权（顶掉旧的）。到期后若仍是这一张，自动作废并 invalidate context。
  func put(_ preauthorization: LoginPreauthorization, context: LAContext) {
    lock.lock()
    let previous = pending
    pending = (preauthorization, context)
    lock.unlock()
    previous.map(Self.expire)
    let ttl = TimeInterval(loginPreauthorizationTtlMs()) / 1000
    DispatchQueue.global().asyncAfter(deadline: .now() + ttl) { [weak self] in
      self?.discard(only: preauthorization)
    }
  }

  /// 取出（离开暂存）。调用方用完负责 `context.invalidate()`。
  func take() -> (preauthorization: LoginPreauthorization, context: LAContext)? {
    lock.lock()
    defer { lock.unlock() }
    let taken = pending
    pending = nil
    return taken
  }

  /// 放弃（取消 / 降级）：作废暂存的预授权。没有不算错。
  func discard() {
    take().map(Self.expire)
  }

  private func discard(only preauthorization: LoginPreauthorization) {
    lock.lock()
    guard let current = pending, current.preauthorization === preauthorization else {
      lock.unlock()
      return
    }
    pending = nil
    lock.unlock()
    Self.expire(current)
  }

  private static func expire(_ entry: (preauthorization: LoginPreauthorization, context: LAContext)) {
    entry.preauthorization.revoke()
    entry.context.invalidate()
  }
}
