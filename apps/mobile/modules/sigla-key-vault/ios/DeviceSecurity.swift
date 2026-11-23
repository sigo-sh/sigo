import LocalAuthentication

// 设备安全门（ADR-0177 决策 6 / contexts/wallet「设备安全门」）：写入金库前的硬门，原生侧判、JS 不可绕。
enum DeviceSecurity {
  struct Status {
    let passcodeSet: Bool
    /// `VaultSecurityLevel` 值域：iOS 的 Keychain 数据保护密钥由 Secure Enclave 守 ⇒ 真机报 `tee`；
    /// 模拟器没有 SEP ⇒ Debug 报 `software`（可建）、Release 报 `softwareRefused`（拒建）。SIGLA-1512。
    let securityLevel: String
    let biometry: String
  }

  static func status() -> Status {
    let context = LAContext()
    // fail-closed：deviceOwnerAuthentication 有设备密码兜底，生物识别锁定 / 未录入都不会让它失败；
    // 任何失败一律按「无锁屏」处理（Keychain 的 WhenPasscodeSet 写入是第二道闸）
    let passcodeSet = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    return Status(passcodeSet: passcodeSet, securityLevel: securityLevel, biometry: biometryName(context.biometryType))
  }

  /// 创建 / 导入 / 落任何新条目前调用。
  static func requireSecureDevice() throws {
    let current = status()
    guard current.passcodeSet else {
      throw VaultException(.deviceNotSecure, "device passcode is not set")
    }
    // `securityLevel` 已把构建豁免收敛进档位：`software` 可建，`softwareRefused` 拒建
    if current.securityLevel == "softwareRefused" {
      throw VaultException(.securityLevelRefused, "no hardware-backed key protection on this device")
    }
  }

  private static var securityLevel: String {
    #if targetEnvironment(simulator)
      return allowsSoftwareLevel ? "software" : "softwareRefused"
    #else
      return "tee"
    #endif
  }

  /// 只有 Debug 包 + 模拟器放行软件级别（自检页要在模拟器上跑）；Release 包恒拒。
  private static var allowsSoftwareLevel: Bool {
    #if DEBUG && targetEnvironment(simulator)
      return true
    #else
      return false
    #endif
  }

  private static func biometryName(_ type: LABiometryType) -> String {
    switch type {
    case .faceID: return "faceId"
    case .touchID: return "touchId"
    default: return "none"
    }
  }
}
