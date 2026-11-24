import ExpoModulesCore
import Foundation
import Security

// 设备钥：P-256 私钥在 Secure Enclave 里生成并签名，钥串只保存指向它的引用，私钥永不出硬件。
// iOS 模拟器没有 Secure Enclave，只在模拟器上回退为钥串里的软件钥（level = simulatorKeychain）；
// 真机拿不到 Secure Enclave 时直接失败，不降级。

internal final class DeviceKeyException: GenericException<String> {
  override var reason: String {
    "Device key operation failed: \(param)"
  }
}

public final class DeviceKeyModule: Module {
  /// 「查找或新建」串行执行：同一别名并发调用不会在钥串里留下两把同标签的钥。
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("HerdbeatDeviceKey")

    AsyncFunction("getKey") { (alias: String) -> [String: Any]? in
      guard let key = try findPrivateKey(alias) else { return nil }
      return try describe(key)
    }

    AsyncFunction("getOrCreateKey") { (alias: String) -> [String: Any] in
      lock.lock()
      defer { lock.unlock() }
      return try describe(try findPrivateKey(alias) ?? createPrivateKey(alias))
    }

    AsyncFunction("sign") { (alias: String, message: String) -> String in
      guard let data = Data(base64Encoded: message) else {
        throw DeviceKeyException("invalid message")
      }
      guard let key = try findPrivateKey(alias) else {
        throw DeviceKeyException("missing key")
      }
      var error: Unmanaged<CFError>?
      guard
        let signature = SecKeyCreateSignature(
          key, .ecdsaSignatureMessageX962SHA256, data as CFData, &error)
      else {
        throw DeviceKeyException(describe(error))
      }
      return (signature as Data).base64EncodedString()
    }
  }

  private func tag(_ alias: String) -> Data {
    Data(alias.utf8)
  }

  private func findPrivateKey(_ alias: String) throws -> SecKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag(alias),
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
      kSecReturnRef as String: true,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let item else {
      throw DeviceKeyException("keychain status \(status)")
    }
    // kSecReturnRef 对 kSecClassKey 恒返回 SecKey。
    return (item as! SecKey)
  }

  private func createPrivateKey(_ alias: String) throws -> SecKey {
    do {
      return try createSecureEnclaveKey(alias)
    } catch {
      #if targetEnvironment(simulator)
        return try createSimulatorKey(alias)
      #else
        throw error
      #endif
    }
  }

  private func createSecureEnclaveKey(_ alias: String) throws -> SecKey {
    var error: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, &error)
    else {
      throw DeviceKeyException(describe(error))
    }
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: tag(alias),
        kSecAttrAccessControl as String: access,
      ],
    ]
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
      throw DeviceKeyException(describe(error))
    }
    return key
  }

  #if targetEnvironment(simulator)
    private func createSimulatorKey(_ alias: String) throws -> SecKey {
      var error: Unmanaged<CFError>?
      let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecPrivateKeyAttrs as String: [
          kSecAttrIsPermanent as String: true,
          kSecAttrApplicationTag as String: tag(alias),
          kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ],
      ]
      guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
        throw DeviceKeyException(describe(error))
      }
      return key
    }
  #endif

  /// 公钥、保护层级，以及实际尝试导出私钥的结果。
  private func describe(_ privateKey: SecKey) throws -> [String: Any] {
    guard let publicKey = SecKeyCopyPublicKey(privateKey) else {
      throw DeviceKeyException("missing public key")
    }
    var error: Unmanaged<CFError>?
    guard let publicBytes = SecKeyCopyExternalRepresentation(publicKey, &error) else {
      throw DeviceKeyException(describe(error))
    }
    let attributes = SecKeyCopyAttributes(privateKey) as? [String: Any]
    let token = attributes?[kSecAttrTokenID as String] as? String
    let inSecureEnclave = token == (kSecAttrTokenIDSecureEnclave as String)
    let exportable = SecKeyCopyExternalRepresentation(privateKey, nil) != nil
    #if targetEnvironment(simulator)
      let fallback = "simulatorKeychain"
    #else
      let fallback = "software"
    #endif
    return [
      "publicKey": (publicBytes as Data).base64EncodedString(),
      "level": inSecureEnclave ? "secureEnclave" : fallback,
      "privateKeyExportable": exportable,
    ]
  }

  private func describe(_ error: Unmanaged<CFError>?) -> String {
    guard let error = error?.takeRetainedValue() else { return "unknown error" }
    return CFErrorCopyDescription(error) as String
  }
}
