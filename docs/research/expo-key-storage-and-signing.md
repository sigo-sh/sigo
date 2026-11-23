# Expo 下私钥存储与签名的能力边界（SIGLA-1458）

> wayfinder research 票，父 map [SIGLA-1456](https://linear.app/forsigner/issue/SIGLA-1456)（mobile 内置钱包技术路线）。
> 调研日 2026-10-16。一级来源 = 本仓 `node_modules` 里**实际安装**的库源码、docs.expo.dev、Apple / Android 开发者文档、库 README / 源码。
> 标 **[未验证]** 的是没拿到一级来源的推断；标 **[意见]** 的是工程判断。

## 0. 一句话结论

iOS Secure Enclave 与 Android Keystore / StrongBox 都**不支持 secp256k1**，所以无论用哪个库、写不写原生模块，HL 签名用的私钥**最终都要以明文出现在普通内存**里；两个库（`expo-secure-store` / `react-native-keychain`）的保护天花板相同——静态时被硬件 AES key 包裹、读出来是 JS 字符串。差别只在**策略面**：passcode 回退、生物识别重录是否毁 key、StrongBox / 硬件级别探测、iCloud 同步开关。推荐栈：**`react-native-keychain`（或 `expo-secure-store` + 自补策略）存「硬件包裹的密文」+ viem/noble 纯 JS 签名 + `expo-crypto` 做随机数源**；自写 Expo Module 只在「私钥永不进 JS」成为审计硬要求时再上，成本 ~600–800 行双语言代码。

## 1. 本仓现状（题面说 SDK 55 / RN 0.83，实际已更高）

来源：[`apps/mobile/package.json`](../../apps/mobile/package.json)、[`apps/mobile/src/bootstrap.ts`](../../apps/mobile/src/bootstrap.ts)、[`apps/mobile/src/platform/auth/agentKeyStore.ts`](../../apps/mobile/src/platform/auth/agentKeyStore.ts)。

| 项 | 实际值 |
|---|---|
| Expo SDK | `expo ~57.0.0`（node_modules 57.0.21） |
| React Native / React | **0.86.3** / 19.2.3（New Architecture + Hermes，SDK 57 默认恒开） |
| 已装：密钥存储 | `expo-secure-store ~57.0.3`（app.json plugins 已注册） |
| 已装：随机数 | `react-native-get-random-values ~1.11.0`（bootstrap 第一批 polyfill）、`expo-crypto ~57.0.2` |
| 已装：签名 | `viem 2.51.3`（→ `@noble/curves 1.9.1` / `@noble/hashes 1.8.0` / `@scure/bip32 1.7.0` / `@scure/bip39 1.6.0`） |
| 已装：托管钱包 | `@privy-io/expo ^0.73.1` + `@privy-io/expo-native-extensions`（embedded wallet，ADR-0046 master 直签路径） |
| 已装：其他 | `react-native-passkeys ^0.4.1`、`@reown/appkit-*`（外部钱包，ADR-0058） |
| **未装** | `react-native-keychain`、`expo-local-authentication`、`react-native-device-crypto`、`react-native-quick-crypto` |
| 原生模块目录 | 无 `apps/mobile/modules/`；只有一个 config plugin `plugins/withTabIcons.js` |

现有用法：`agentKeyStore.ts` 用 `expo-secure-store` 以 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`、`requireAuthentication` 缺省（false）存**外部钱包的 agent 私钥**（低权限 key，只能下单不能动资金）。这条路对 agent 够用；对内置钱包的 **master 私钥 / 助记词**，策略面要重新选（见 §2.4、§5）。

## 2. `expo-secure-store` vs `react-native-keychain` 实际保护等级

### 2.1 iOS（两者都是 `kSecClassGenericPassword` Keychain 项）

Apple 对 Keychain 项的保护：每条记录用 AES-256-GCM 按行加密，密钥由 Secure Enclave 派生并绑定 accessibility class（<https://support.apple.com/guide/security/keychain-data-protection-overview-secb0694df1a/web>）。两库都没有、也不可能把 secp256k1 放进 SE——SE 只支持 P-256（<https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave>）。

| 能力 | `expo-secure-store` 57.0.3（已装源码核实） | `react-native-keychain` 10.0.0 |
|---|---|---|
| accessibility class | 7 个常量全暴露（`SecureStoreAccessible.swift`），**默认 `whenUnlocked`**（`SecureStoreOptions.swift`） | 6 个（无 `ALWAYS*`），**默认 `AfterFirstUnlock`**（更弱） |
| iCloud Keychain 同步 | **从不**设 `kSecAttrSynchronizable`（`query()` 只放 class/service/generic/account/accessGroup）→ 永不同步 | 可选 `cloudSync`（→ `kSecAttrSynchronizable`），默认关 |
| 生物识别门 | `requireAuthentication: true` → `SecAccessControlCreateWithFlags(accessibility, .biometryCurrentSet)`，**硬编码**，无 passcode 回退；缺 `NSFaceIDUsageDescription` 直接抛 `MissingPlistKeyException`（config plugin 会注入） | `ACCESS_CONTROL` 7 种：`USER_PRESENCE` / `BIOMETRY_ANY` / `BIOMETRY_CURRENT_SET` / `DEVICE_PASSCODE` / `APPLICATION_PASSWORD` / `BIOMETRY_ANY_OR_DEVICE_PASSCODE` / `BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE` |
| 生物识别重录后 | `.biometryCurrentSet` → 项**永久不可读**（Apple 语义，<https://developer.apple.com/documentation/security/secaccesscontrolcreateflags>）；expo 读到非 success 状态抛 `KeyChainException` | 选 `BIOMETRY_ANY*` 或 `*_OR_DEVICE_PASSCODE` 可存活 |
| accessGroup（多 App / Extension 共享） | 支持 `accessGroup` | 支持 `accessGroup` |
| 读取时的 prompt | `authenticationPrompt` → `kSecUseOperationPrompt`，只在读 / 更新已存在的 auth 项时弹 | `authenticationPrompt` 同理 |
| 大小 | 源码无限制；文档提醒部分 iOS 版本拒绝 >~2048 bytes（<https://docs.expo.dev/versions/v57.0.0/sdk/securestore/>）——助记词 / 32 字节 key 远小于此 | 同 Keychain 限制 |
| 已知坑 | SDK 57 改 `keychainAccessible` 覆盖写时不生效（走 `SecItemUpdate` 只更新 `kSecValueData`，源码可见；58.0.0 修，PR expo/expo#49128）→ **换 class 要先 delete 再 set** | — |
| 卸载重装 | Keychain 项**存活**（同 bundle id）——与 Android 行为不一致 | 同 |
| 模拟器 | 无生物识别 prompt；Expo Go 不支持 `requireAuthentication` | 非 Expo Go |

Apple 各 class 语义（<https://developer.apple.com/documentation/security/ksecattraccessiblewhenpasscodesetthisdeviceonly>、同页兄弟常量）：
- `*ThisDeviceOnly`：不进 iCloud Keychain、不随加密备份迁到新机、备份恢复到**同一台**机器可见。
- `WhenPasscodeSetThisDeviceOnly`：额外要求设备设了 passcode；**用户关掉 passcode 时该项被系统删除**——对助记词这是「强保护 vs 误删」的取舍（Safe mobile 选的是 `WhenUnlockedThisDeviceOnly` + SE key ACL 做门，见 §3）。

### 2.2 Android（两者都是 AndroidKeyStore AES-256-GCM key 包裹，密文落 App 私有存储）

| 能力 | `expo-secure-store` 57.0.3（已装源码核实：`SecureStoreModule.kt` / `encryptors/AESEncryptor.kt` / `AuthenticationHelper.kt`） | `react-native-keychain` 10.0.0 |
|---|---|---|
| 包裹 key | `KeyGenParameterSpec(alias, ENCRYPT\|DECRYPT).setKeySize(256).setBlockModes(GCM).setEncryptionPaddings(NONE).setUserAuthenticationRequired(options.requireAuthentication)`——**仅此四项** | AES-GCM + `setRandomizedEncryptionRequired(true)`；auth key 用 `setUserAuthenticationParameters(5s, BIOMETRIC_STRONG \| DEVICE_CREDENTIAL)` |
| StrongBox | **从不**调 `setIsStrongBoxBacked`；不查 `KeyInfo.isInsideSecureHardware` / `getSecurityLevel` | 尝试 `setIsStrongBoxBacked(true)`，失败回退；读 `KeyInfo` 校验硬件；`securityLevel: SECURE_HARDWARE` 可拒绝纯软件 key；`getSecurityLevel()` 把「仅 StrongBox」当硬件、TEE 低报 |
| 生物识别门 | `requireAuthentication: true` → `setUserAuthenticationRequired(true)` 无 `setUserAuthenticationParameters` ⇒ **per-use、仅 BIOMETRIC_STRONG、无 PIN 回退**；`BiometricPrompt` 带 `CryptoObject(cipher)`（真绑定），`canAuthenticate(BIOMETRIC_STRONG)` 探测 | `BIOMETRIC_STRONG \| DEVICE_CREDENTIAL` + 5s 有效期 → 有 PIN 回退 |
| 生物识别重录后 | 未调 `setInvalidatedByBiometricEnrollment(false)` → 默认 true → `KeyPermanentlyInvalidatedException`：读返回 null，写则**删掉该 keychainService 下全部 auth 项**后重试（`removeAllEntriesUnderKeychainService`） | 含 `DEVICE_CREDENTIAL` 的 key 不随重录失效（<https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec.Builder#setInvalidatedByBiometricEnrollment(boolean)>） |
| `setUnlockedDeviceRequired` | 无 | 无 |
| 密文落点 | `SharedPreferences("SecureStore")`，JSON `{ct, iv, tlen, scheme, keystoreAlias, requireAuthentication}` | Jetpack DataStore |
| Auto Backup | config plugin 自动写 `android:fullBackupContent` / `android:dataExtractionRules`，排除 `sharedpref/SecureStore`（`secure_store_backup_rules.xml` / `secure_store_data_extraction_rules.xml`，已装源码核实；`configureAndroidBackup` 默认 true，有其他规则时只 warn 不覆盖） | **不带**任何备份排除规则 → 密文会被 Auto Backup 带走（Keystore key 不会，恢复后解不开）；要自己写 `dataExtractionRules` |
| 卸载重装 | Keystore key 随卸载消失；读到 `BadPaddingException` 自动删密文返回 null（源码注释明说） | 同 |
| minSdk | 跟 Expo（SDK 57 = 24） | 23 |

Android Keystore / StrongBox 的硬性边界（<https://developer.android.com/privacy-and-security/keystore>）：StrongBox 只支持 RSA 2048、AES 128/256、ECDSA/ECDH **P-256**、HMAC-SHA256、3DES；系统 EC 实现（Conscrypt）只有 NIST 曲线（prime256v1/secp224r1/secp256r1/secp384r1/secp521r1），**无 secp256k1**；内置 BouncyCastle 的 EC 自 Android P 起弃用且显式指定 `"BC"` 会抛（<https://android-developers.googleblog.com/2018/03/cryptography-changes-in-android-p.html>、<https://developer.android.com/privacy-and-security/cryptography>）。Key attestation（<https://developer.android.com/privacy-and-security/security-key-attestation>）只能证明「这把 AES/EC 包裹 key 在 TEE/StrongBox 里」，证明不了 secp256k1 私钥的任何事。

### 2.3 维护状态与 Expo 兼容

- `react-native-keychain`：npm latest **10.0.0（2025-03-23）**，master 已有 TurboModule 实现但未发版；10.0.0 在 RN 0.86 New Arch 下走 interop layer **[RN 0.86 实机未验证]**。无 config plugin 也不需要（`expo prebuild` autolink），`NSFaceIDUsageDescription` 走 `ios.infoPlist`。使用者：Rainbow、MetaMask Mobile、Safe mobile（§3）。
- `expo-secure-store`：随 Expo SDK 发版，Expo Modules API 实现，New Arch 原生支持，零额外配置。

### 2.4 对本仓的判断 **[意见]**

| 维度 | 结论 |
|---|---|
| 静态保护天花板 | 两者**相同**：硬件 AES 包裹 + App 沙箱；读出即明文 JS string |
| agent 私钥（现状） | `expo-secure-store` + `WHEN_UNLOCKED_THIS_DEVICE_ONLY` 够用，不动 |
| master 助记词 / 私钥 | 必须有「生物识别门 **且** 有 passcode 回退 **且** 重录生物识别不毁 key」——`expo-secure-store` 57 的 `requireAuthentication` 三条都不满足（iOS `.biometryCurrentSet` 硬编码、Android 无 `DEVICE_CREDENTIAL`）。不加门则退化成「App 启动即可读」。 |
| 两条可行路 | (a) `react-native-keychain`：`ACCESS_CONTROL.BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE` + `ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY` + Android `securityLevel: SECURE_HARDWARE`，自己补 `dataExtractionRules`；(b) `expo-secure-store` 存密文 + 自写 Expo Module 掌管 SE/Keystore wrapping key（§3 Safe 模式），门做在 wrapping key 的 ACL 上，secure-store 只当 blob 仓库 |

## 3. SE / Keystore 不支持 secp256k1 时的标准做法：信封加密（envelope / wrapping）

模式：secp256k1 私钥 / BIP-39 seed 在软件生成 → 用一把**硬件内生成、不可导出**的 wrapping key 加密 → 密文落 Keychain / Keystore-backed 存储 → 签名时解密到内存、签完清零。两库的 Android 实现本身就是这个模式（AES key 在 Keystore，密文在 prefs）；iOS Keychain 项本身也由 SE 派生 key 加密——所以「直接存 Keychain」已经是信封加密的一种，区别在**门挂在哪把 key 上**。

显式自控 wrapping key 的实例——Safe{Wallet} mobile（`safe-global/safe-wallet-monorepo` `apps/mobile`，Expo 55 / RN 0.83，GPL-3.0 只看思路）：

- `services/key-storage/key-storage.service.ts`：`react-native-device-crypto` 0.1.7（ISC）在 iOS 建 SE P-256 key（`kSecAttrTokenIDSecureEnclave`，ACL `kSecAccessControlBiometryCurrentSet | kSecAccessControlPrivateKeyUsage`，accessibility `WhenUnlockedThisDeviceOnly`），用 **ECIES**（`kSecKeyAlgorithmECIESEncryptionCofactorX963SHA256AESGCM`）加解密私钥 hex；Android 建 Keystore AES-GCM key（`setRandomizedEncryptionRequired(true)`、探测后 `setIsStrongBoxBacked(true)`、`setUserAuthenticationRequired(true)` + `BiometricPrompt.CryptoObject(cipher)`）。
- 密文 `{encryptedPassword, iv}` JSON 用 `react-native-keychain` `setGenericPassword(..., { accessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY })` 持久化；**生物识别门在 SE/Keystore key ACL，不在 keychain 项**。
- 签名全在 JS（ethers v6）；明文私钥每次签名进 JS heap。seed phrase 只用来派生叶子私钥，**HD 根不落盘**。
- 失效处理：iOS `AKSError -536362999` / Android `Key permanently invalidated` → 提示重新导入 signer。
- 代价：device-crypto 0.1.7 Safe 打了 yarn patch（StrongBox 探测、备份恢复后公钥孤儿、错误码），Android 刻意去掉 `DEVICE_CREDENTIAL` 回退、iOS 模拟器全降级。

Uniswap 走另一极：Rust `ethers-rs-mobile` 编成 xcframework / .so，私钥从 Keychain 取、签名在 Swift/Rust，**私钥永不进 JS**（<https://blog.uniswap.org/uniswap-mobile-wallet-dev>、<https://github.com/Uniswap/ethers-rs-mobile>）。其余开源钱包（Rainbow / MetaMask / Valora）的私钥层对比归 SIGLA-1457，本文不展开。

**对 Sigla 的含义 [意见]**：信封加密不提升「静态」安全（Keychain 已有），提升的是三件事——(1) 门可以精确配（passcode 回退 / 重录策略 / `setUnlockedDeviceRequired`）；(2) Android 可强制 StrongBox 且可 attestation；(3) 把「解密」挪到原生后，下一步「签名也挪到原生」只是加一个函数。只要签名仍在 JS，就别指望信封加密挡住能执行任意 JS 的攻击者。

## 4. 生物识别门：`expo-local-authentication` vs Keychain / Keystore `accessControl`

| | `expo-local-authentication` 57.0.3（未装） | Keychain `SecAccessControl` / Keystore `setUserAuthenticationRequired` |
|---|---|---|
| 返回物 | `authenticateAsync()` → `{ success: true } \| { success: false, error }`（<https://docs.expo.dev/versions/latest/sdk/local-authentication/>），**纯布尔，不绑任何 key**；文档无 `CryptoObject` / `LAContext` 透出 | iOS：读 Keychain 项时系统自己评估 LAContext，不过门 `SecItemCopyMatching` 不返回数据（<https://developer.apple.com/documentation/localauthentication/accessing-keychain-items-with-face-id-or-touch-id>）；Android：`BiometricPrompt.authenticate(promptInfo, CryptoObject(cipher))`，key 在认证成功前对 cipher 不可用（<https://developer.android.com/identity/sign-in/biometric-auth#crypto>） |
| 可绕性 | JS 层 if 判断——Frida / 调试器 / 篡改 bundle 可直接跳过；越狱机上**不构成**密钥保护 | 门由 OS 内核 / SE / TEE 执行，绕过需攻破 OS 而非 App |
| 适合干什么 | UI 门（打开 App、查看余额、进设置） | **解密 / 签名前的硬门** |
| 回退与级别 | `disableDeviceFallback`、Android `biometricsSecurityLevel: 'weak' \| 'strong'`、`getEnrolledLevelAsync()` → `NONE / SECRET / BIOMETRIC_WEAK / BIOMETRIC_STRONG` | iOS `userPresence`（biometry 或 passcode）/ `biometryAny` / `biometryCurrentSet` / `devicePasscode`；Android `AUTH_BIOMETRIC_STRONG`（Class 3）/ `AUTH_DEVICE_CREDENTIAL`，per-use（duration 0）**必须**带 CryptoObject |
| 重录生物识别 | 不受影响（只是 UI） | iOS `biometryCurrentSet` 项失效；Android 默认 `setInvalidatedByBiometricEnrollment(true)` 失效，带 `DEVICE_CREDENTIAL` 则不失效 |

**结论 [意见]**：两者**不是替代关系**。密钥门必须挂在 Keychain / Keystore ACL 上（`react-native-keychain` 的 `accessControl` 或自写模块的 wrapping key）；`expo-local-authentication` 只配做 App 级 UI 门，并可用 `getEnrolledLevelAsync()` 在导入助记词前判断设备是否满足「有 passcode + 有强生物识别」再放行。`expo-secure-store` 的 `requireAuthentication` 虽是真 ACL，但策略不可配（见 §2）。

## 5. 自写 Expo Module（Swift / Kotlin）做签名：成本与 prebuild 兼容

### 5.1 兼容性——无疑虑

- 本地模块：`npx create-expo-module@latest --local` 生成 `modules/<name>/{ios,android,src,expo-module.config.json}`（<https://docs.expo.dev/modules/get-started/>）；autolinking 默认扫 `./modules/`（`nativeModulesDir`）并只认带 `expo-module.config.json` 的目录（<https://docs.expo.dev/modules/autolinking/>）。
- `expo prebuild --clean` 只删 `ios/` `android/`（<https://docs.expo.dev/workflow/continuous-native-generation/>），`modules/` 在其外 → 每次 prebuild 由 autolinking 重新接入；EAS Build 本身就是跑 prebuild，无额外配置。本仓已是 CNG + dev client（`pnpm ios`、eas.json `development` profile），**不增加工作流成本**；Expo Go 本就不支持自定义原生代码（<https://docs.expo.dev/faq/>）。
- Info.plist / entitlements / Manifest 走 config plugin（`withInfoPlist` / `withEntitlementsPlist` / `withAndroidManifest`，<https://docs.expo.dev/config-plugins/mods/>），本仓已有 `plugins/withTabIcons.js` 先例。
- Module API：`AsyncFunction` 默认不在 JS 线程跑；`Uint8Array` ↔ `Data` / `ByteArray` 直传（SDK 50+），32 字节 hash 进、65 字节签名出不需 base64（<https://docs.expo.dev/modules/module-api/>）。走 JSI，与 TurboModule 同量级性能（<https://docs.expo.dev/modules/overview/>）。
- SDK 57 工具链钉死：iOS 16.4+ / Xcode 26.4+ / Swift 6.0（`ExpoModulesCore.podspec` sdk-57）；Android minSdk 24 / compileSdk 36 / **Kotlin 2.0.21**（`ExpoModulesCorePlugin.gradle` sdk-57，可用 `expo-build-properties` 覆盖）。第三方 Kotlin 库需与 2.0.x 兼容 **[secp256k1-kmp 元数据兼容未实测]**。第三方原生依赖：iOS 在模块 podspec 加 CocoaPods 依赖（文档未提 SwiftPM），Android 在模块 `build.gradle` 加 Maven 坐标（<https://docs.expo.dev/modules/third-party-library/>）。

### 5.2 原生 secp256k1 实现选项

| 平台 | 系统能力 | 可用绑定 |
|---|---|---|
| iOS | CryptoKit 只有 P-256 / P-384 / P-521 / Curve25519，**无 secp256k1**（<https://developer.apple.com/documentation/cryptokit>；Apple DTS 明示 <https://developer.apple.com/forums/thread/680572>） | `21-DOT-DEV/swift-secp256k1`（前 GigaBitcoin，模块名 `P256K`，包 Bitcoin Core libsecp256k1，含 ECDSA **recovery**；有 CocoaPods pod `P256K` 和 XCFramework，0.22+ 要 Swift 6.1，<https://github.com/21-DOT-DEV/swift-secp256k1>）；或直接 vendor libsecp256k1 C 源进模块 `ios/` |
| Android | 系统 JCA 无 secp256k1（§2.2） | `fr.acinq.secp256k1:secp256k1-kmp-jni-android`（JNI 到 libsecp256k1，有 `sign` / `verify` / `ecdsaRecover` / `signatureNormalize`，<https://github.com/ACINQ/secp256k1-kmp>）；注意接口**没有** `signRecoverable`，EVM 的 `v` 要对 recid 0/1 各 `ecdsaRecover` 一次比对公钥 **[基于接口推断，需实测]**；或自带 `org.bouncycastle:bcprov-jdk18on`（web3j 路线，有与系统 BC 类名冲突史） |
| Rust | — | Uniswap `ethers-rs-mobile`：Rust 工具链 + cargo-ndk + xcframework + 二进制管理，对「只要 sign/recover + keccak」属过重 **[意见]** |

### 5.3 成本估算 **[全部为经验估算]**

| 项 | 规模 |
|---|---|
| 模块骨架（config / podspec / build.gradle / TS 类型） | ~100 行，模板生成 |
| Swift：SE wrapping key + Keychain 读写 + P256K 签名 / recovery + 错误映射 | ~150–250 行 |
| Kotlin：Keystore AES 包裹（StrongBox 探测、`setUserAuthenticationParameters`）+ 持久化 + secp256k1-kmp 签名 + recid 推导 | ~200–300 行 |
| config plugin（Face ID 文案 / keychain-access-groups / USE_BIOMETRIC） | ~50 行 |
| JS：viem `toAccount({ signMessage, signTransaction, signTypedData })` 适配——hash 在 JS 用 viem 算，原生只做 secp256k1 | ~100 行 |
| **合计** | **~600–800 行，两种语言，两个 libsecp256k1 绑定** |

维护面：每次 Expo SDK 大版本跟 Kotlin / Swift 版本；两个绑定的版本跟进；EAS 镜像 NDK / CocoaPods 变化。审计面：Keychain / Keystore ACL 策略、内存清零（Swift `Data` / Kotlin `ByteArray` 都不保证 zeroize）、JS↔native 边界只传 hash 不传私钥。**这条路线唯一的安全增益是「私钥永不进 JS」**；若私钥本来就在 JS 生成（viem `generateMnemonic`），生成那一刻仍在 JS heap——要完整兑现，生成 / 导入 / 派生也得挪到原生（BIP-39 PBKDF2 + BIP-32 都在原生做），规模再翻一倍。

## 6. Hermes 下 viem / @noble 签名性能与随机数源

### 6.1 viem 签名栈（源码核实，本仓 2.51.3）

- `accounts/utils/sign.ts`：`secp256k1.sign(hash, privateKey, { lowS: true, extraEntropy })`，`extraEntropy` 默认 `false` → **RFC 6979 确定性 k，签名路径不需要 RNG**（<https://github.com/wevm/viem/blob/main/src/accounts/utils/sign.ts>）。
- `generatePrivateKey` → `secp256k1.utils.randomPrivateKey()`；`generateMnemonic` → `@scure/bip39`（`randomBytes` 来自 `@noble/hashes/utils`，缺 `globalThis.crypto.getRandomValues` 直接抛 `crypto.getRandomValues must be defined`，<https://github.com/paulmillr/noble-hashes/blob/main/src/utils.ts>）；`mnemonicToAccount` → `mnemonicToSeedSync`（PBKDF2-SHA512 2048 轮）→ `@scure/bip32 HDKey.derive("m/44'/60'/0'/0/0")`（每级 HMAC-SHA512 + 一次 secp256k1 点乘）。
- keccak 来自 `@noble/hashes/sha3`（纯 JS）。viem 兼容页要求 `BigInt` / `TextEncoder` / `fetch` / `Error.cause`，未提 RN（<https://viem.sh/docs/compatibility>）；本仓 bootstrap 已补 `fast-text-encoding`、Hermes 原生 BigInt（<https://github.com/facebook/hermes/blob/main/doc/Features.md>）。
- `@noble/curves` 1.9.1 有 Trail of Bits / Cure53 / Kudelski 审计（<https://github.com/paulmillr/noble-curves>）；只 import `@noble/curves/secp256k1` 子路径，全包 import 会在模块顶层做 BLS 预计算拖慢启动（noble-curves#229）。

### 6.2 性能

| 数据点 | 值 | 来源 |
|---|---|---|
| noble secp256k1 sign，Apple M4 / Node | 237 μs（4,217 ops/s） | noble-curves README |
| viem `account.sign`，本机 Node 26 / V8（本次实测，200 次均值） | **0.23 ms** | 本仓 `apps/mobile` 下 node 脚本 |
| `generateMnemonic` + `mnemonicToAccount`，本机 Node | **11.3 ms** | 同上 |
| Hermes vs Node，公钥密码学 1000 次 | 1,927 ms vs 271 ms ≈ **7×**；维护者："The main limitation is the performance of the bigint implementation" | <https://github.com/facebook/hermes/issues/1868> |
| Hermes vs Node，SHA-512 1000 次 | 32 ms vs 6 ms ≈ 5×（无 BigInt，缺整数类型） | <https://github.com/facebook/hermes/issues/1876> |
| Hermes BigInt 除法 vs 位运算 | ~30× 差（V8 3.5×） | <https://github.com/paulmillr/noble-curves/issues/226> |

**推算 [未验证，无真机数据]**：手机 Hermes 单次 secp256k1 sign ≈ 0.23 ms × 7（Hermes）× 2–4（手机 vs M 系）≈ **5–15 ms**，首次调用加基点预计算（可达数百 ms，建议 App 启动后预热一次）；EIP-712 的若干次 keccak 为 μs–ms 级。导入助记词：PBKDF2 4096 次 SHA-512 压缩 ≈ 0.3–1 s + 5 级派生几十 ms ≈ **0.5–1.5 s 一次性**，需 loading 态；若不可接受，这一步（而不是 sign）最值得挪原生。**建议**：下一步写 spike 在 dev client 用 `performance.now()` 实测 100 次 `signTypedData` + 1 次 `mnemonicToAccount`，iOS 模拟器与 Android 真机各一组，写 FINDINGS。

`react-native-quick-crypto`（Nitro Modules，New Arch only，宣称比 JS 快数百倍，<https://github.com/margelo/react-native-quick-crypto>）**不是**即插即用加速器：viem 的 sign 固定走 `@noble/curves`，node `crypto` 的 ECDSA 也不返回 recovery id；其 OpenSSL 构建是否启用 secp256k1 **[未验证]**。

### 6.3 随机数源

| 层 | 事实 | 来源 |
|---|---|---|
| RN / Hermes | **没有** WebCrypto，`globalThis.crypto` 不存在；Expo Winter runtime 装 `URL / fetch / structuredClone / TextEncoderStream` 等，**不装 crypto** | <https://reactnative.dev/docs/javascript-environment>；`expo/src/winter/runtime.native.ts` |
| `expo-crypto` 57（已装） | 导出 `getRandomValues(typedArray)`（同步、原地填充，JSI 传 typed array 无 base64）、`getRandomBytes(Async)`、`randomUUID`、`digest`（SHA-1/256/384/512、MD5，**无 keccak**）；SDK 57 新增 **AES-GCM 原生 API**（`AESEncryptionKey` / `aesEncryptAsync` / `aesDecryptAsync`，`build/aes/`）——但 key 由 JS 持有、与 Keystore / SE 无关。**不**自动安装 `globalThis.crypto` polyfill；原生 iOS `SecRandomCopyBytes(kSecRandomDefault)`、Android `java.security.SecureRandom` | 已装源码 `ios/CryptoModule.swift` / `android/.../CryptoModule.kt`；<https://docs.expo.dev/versions/latest/sdk/crypto/> |
| `react-native-get-random-values` 1.11（已装，bootstrap 已 import） | 安装 `global.crypto.getRandomValues`；**检测到 `global.expo.modules.ExpoCrypto.getRandomValues` 时直接转调 expo-crypto**（本仓命中此分支），否则走自带 legacy NativeModule（iOS `SecRandomCopyBytes`、Android `SecureRandom`）返回 base64；远程 Chrome 调试下回落 `Math.random` 并告警（bridgeless 下不会） | 已装源码 `index.js` / `ios/RNGetRandomValues.m` / `android/.../RNGetRandomValuesModule.java`。2.0.0 已改 TurboModule，peer `react-native >= 0.81` |
| 替代 | `expo-standard-web-crypto`（Expo 官方，只实现 `getRandomValues`，依赖 expo-crypto） | <https://github.com/expo/expo/tree/main/packages/expo-standard-web-crypto> |

**结论**：两条路底层 RNG 相同（`SecRandomCopyBytes` / `SecureRandom`），本仓现状已经是「`react-native-get-random-values` 外壳 → `expo-crypto` 实现」。可选收敛：用 5 行自写 polyfill（`globalThis.crypto = { getRandomValues: Crypto.getRandomValues, randomUUID: Crypto.randomUUID }`）或 `expo-standard-web-crypto` 替掉 `react-native-get-random-values`，少一个 legacy 原生模块 **[意见]**；注意 `@ethersproject/shims` 也在 bootstrap 里（Privy 要求），它会碰 `global.crypto`，顺序要留意。

## 7. 能力矩阵

| 能力 | `expo-secure-store` 57 | `react-native-keychain` 10 | 自写 Expo Module（SE/Keystore wrapping + 原生 secp256k1） | `expo-local-authentication` |
|---|---|---|---|---|
| secp256k1 私钥进硬件 | ✗（平台不支持） | ✗ | ✗（只能包裹） | — |
| 静态硬件包裹 | ✓ | ✓ | ✓ | — |
| iOS accessibility 可选 | ✓ 7 类，默认 WhenUnlocked | ✓ 6 类，默认 AfterFirstUnlock | ✓ 自定 | — |
| iCloud Keychain 同步 | 永不 | 可选 `cloudSync` | 自定 | — |
| 生物识别门 = 真 ACL | ✓ 但策略硬编码（iOS `biometryCurrentSet`、Android biometric-only per-use） | ✓ 7 种策略，含 passcode 回退 | ✓ 完全自定（含 `setUnlockedDeviceRequired`、`kSecAccessControlPrivateKeyUsage`） | ✗（UI 布尔） |
| 重录生物识别不毁 key | ✗ | ✓（选 `*_OR_DEVICE_PASSCODE` / `BIOMETRY_ANY`） | 自定 | n/a |
| StrongBox / 硬件级别探测 | ✗ | ✓（有缺陷：TEE 低报） | ✓ + attestation | — |
| Android 备份排除 | ✓ 自动 | ✗ 要自写 | 自写 | — |
| 私钥不进 JS | ✗ | ✗ | ✓（签名也在原生时） | — |
| Expo prebuild / EAS | 原生支持 | autolink，无 plugin | `modules/` + autolink | 原生支持 |
| 新增原生代码 | 0 | 0 | ~600–800 行 | 0 |
| 维护 | 随 Expo SDK | 社区，latest 2025-03 | 自己 | 随 Expo SDK |

## 8. 推荐栈 **[意见，供 SIGLA-1462「私钥层放 JS 还是原生」拍板]**

**阶段 A（可直接拆票）**：
1. **存储**：`react-native-keychain` 10 存 master 助记词 / 私钥，`ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY` + `ACCESS_CONTROL.BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE` + Android `securityLevel: SECURE_HARDWARE`，自补 `dataExtractionRules`（可复用 expo-secure-store 的 xml 形态）。agent key 继续用现有 `expo-secure-store`。
   - 若不想引第二个存储库：改用 `expo-secure-store` 存密文 + 自写最小 Expo Module 只管 wrapping key（Safe 模式，~200 行），门挂在 wrapping key 上——这是阶段 B 的子集，先做它不白费。
2. **签名**：viem `privateKeyToAccount` / `mnemonicToAccount` 纯 JS；App 启动预热一次 sign；助记词导入放 loading。先跑 §6.2 的真机 spike 拿数字。
3. **RNG**：`expo-crypto` 实现（现状已是），可收敛掉 `react-native-get-random-values`。
4. **UI 门**：`expo-local-authentication` 的 `getEnrolledLevelAsync()` 做导入前设备门槛检查（要求 ≥ `SECRET`，推荐 `BIOMETRIC_STRONG`）；它**不**替代 Keychain ACL。
5. 签完 `fill(0)` 清明文（现有 `encryptedLocalWalletSource.ts` 的做法沿用），私钥不放 React state。

**阶段 B（审计提出「私钥不进 JS」硬要求时）**：自写 Expo Module——iOS pod `P256K` + Keychain / SE；Android `secp256k1-kmp-jni-android` + Keystore；JS 侧 viem `toAccount` 适配，hash 在 JS、签名在原生；生成 / 导入 / BIP-32 派生一并挪原生才算完整。prebuild / EAS 零阻碍，成本 ~600–800 行 ×2（含派生）。

**不推荐**：Rust / ethers-rs-mobile 路线（投入与收益不匹配）；`expo-secure-store` 的 `requireAuthentication` 直接套在助记词上（重录 Face ID 即丢 key）；`expo-local-authentication` 当密钥门。

## 9. 待实测 / 留给后续票

- Hermes 真机签名与 BIP-39/32 派生耗时（§6.2）→ 建议 `docs/spikes/` 新 spike。
- `react-native-keychain` 10.0.0 在 RN 0.86 New Arch 下的 interop 行为；master TurboModule 版何时发版。
- `secp256k1-kmp` 与 Expo SDK 57 Kotlin 2.0.21 的兼容；`P256K` pod 最低 iOS 版本。
- 卸载重装 / 换机 / 关 passcode 三种场景下各 accessibility class 的实际表现（与 SIGLA-1464 备份恢复方案绑定）。
- 开源钱包私钥层横向对比归 SIGLA-1457；托管服务（Privy 等）归 SIGLA-1459。
