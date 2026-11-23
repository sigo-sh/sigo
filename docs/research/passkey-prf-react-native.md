# Passkey PRF 扩展在 React Native（react-native-passkeys / iOS 18+ / Android Credential Manager）的可用性

- 票：SIGLA-1474（parent SIGLA-1456）· 服务于 SIGLA-1464 D2「v2 是否用 PRF 替换密码腿」
- 日期：2026-10-17
- 方法：只采一级来源（W3C 规范、Apple / Android 官方文档、库源码与 GitHub 记录、厂商自家发布说明 / 论坛），每条结论附 URL；拿不到一级来源的标 **[未验证]**。Apple Developer Forums 里 Apple 工程师的回复按一级来源计，其他开发者的帖子按「现场证据」计并单独标注。

## TL;DR

1. **库已经透出 PRF**：`react-native-passkeys` 自 v0.4.0（2025-10-07）起在 iOS / Android / Web 三端支持 `extensions.prf`（`eval` + `evalByCredential`），本仓装的 0.4.1 已包含；**不需要自写 Expo Module**。但 Android 侧把 `androidx.credentials` 钉在 `1.3.0-alpha01`，早于「Android 13 及以下支持 PRF creation」的修复（1.3.0-alpha04），要靠 Gradle 版本提升或 patch 覆盖。
2. **平台底线**：iOS 18.0 / macOS 15.0（Apple API 的 `introducedAt`）；Android 走 Credential Manager，PRF 由 provider 决定，Jetpack 本身是 JSON 透传。
3. **跨设备一致性不是免费的**：W3C 规范和 Apple 文档都承诺「同 passkey + 同输入 → 同输出」，但 Apple 实现在 iOS 18.0–18.3 有 hybrid（扫码）路径输出不一致的 bug（Apple 工程师确认，18.4 修复），而 2026 年的论坛报告显示 **iOS 26 ↔ iOS 18.6 混版本、iPhone ↔ Mac 仍有不一致**，Apple 工程师回复「不应发生，请提 Feedback」，无修复版本号。
4. **丢 passkey = 丢密钥**：PRF 输出不可导出（Apple 明文要求「不要存储或导出」），passkey 丢失（换生态 / 账号被锁 / 无法通过 iCloud Keychain escrow 或 GPM PIN 恢复）后云备份作废。**手抄助记词兜底不可取消**。
5. **对 D2 的建议**：v2 **不要用 PRF 替换密码腿**，最多作为「第三条腿」（`prfBacked`）并行加入，且要以「注册时拿到 `enabled: true` + 立刻用一次 assertion 回读验证」为准入条件；在 Apple 把混版本一致性问题收口前，iOS 侧的 PRF 腿只能标「实验性」。详见 §6。

---

## 1. 规范基线（W3C WebAuthn Level 3 §10.1.4 `prf`）

来源：<https://w3c.github.io/webauthn/#prf-extension>（Editor's Draft，标题 "Web Authentication: An API for accessing Public Key Credentials - Level 3"）

- 语义：「allows a Relying Party to evaluate outputs from a pseudo-random function (PRF) associated with a credential. The PRFs provided by this extension map from BufferSources of any length to 32-byte BufferSources.」动机示例正是「PRF outputs could be used as symmetric keys to encrypt user data」。
- 适用操作：Registration **和** Authentication。
- 输入：`eval: { first, second? }`、`evalByCredential: record<credId, {first, second?}>`（仅 assertion 且 `allowCredentials` 非空时允许，否则 `NotSupportedError`）。
- 输出：`enabled`（注册时才有意义）、`results: { first, second? }`。
- **注册时不一定出结果**：「Not all authenticators support evaluating the PRFs during credential creation so outputs may, or may not, be provided. If not, then an assertion is needed in order to obtain the outputs.」⇒ 实现上必须接受「注册只拿 `enabled`，再做一次 assertion 才拿密钥」的两步流程。
- 输入先经上下文哈希：`salt = SHA-256(UTF8Encode("WebAuthn PRF") || 0x00 || input)`，再交给底层（CTAP2 `hmac-secret` 或平台自定实现）。
- **确定性**（抽象 authenticator 处理）：「Let PRF be a pseudo-random function whose outputs are exactly 32 bytes long … Associate PRF with the current credential for the lifetime of the credential.」—— 即 PRF 与 credential 终身绑定，这是「同 passkey 同输入同输出」的规范依据；但规范对 **平台如何把这个 PRF 跟随 passkey 同步** 只字未提（它是 authenticator 实现细节），一致性要看各厂商。
- 「Authenticator extension outputs MUST NOT contain cleartext PRF outputs.」—— PRF 结果只在客户端，RP 服务端（本仓 `apps/server`）永远看不到，这与 ADR-0083「server 不是金融状态权威源」天然相容。
- 规范澄清：PRF 不强制底层出现 `hmac-secret` authenticator 扩展（Apple 论坛 <https://developer.apple.com/forums/thread/782466> 中提问者自结：「The WebAuthn spec is being fixed to make it clear that hmac-secret is in fact not required.」），所以不能用 authenticatorData 里有没有 `hmac-secret` 来判定 PRF 可用，只能看 `clientExtensionResults.prf`。

## 2. 库现状：`react-native-passkeys` 0.4.1

### 2.1 版本线

来源：GitHub releases <https://github.com/peterferguson/react-native-passkeys/releases>、issue #31 <https://github.com/peterferguson/react-native-passkeys/issues/31>、PR #51 <https://github.com/peterferguson/react-native-passkeys/pull/51>、PR #52 <https://github.com/peterferguson/react-native-passkeys/pull/52>

| 版本 | 日期 | 与 PRF 的关系 |
|---|---|---|
| v0.3.x | 2025-10-07 | 只有 `largeBlob`（iOS 17+） |
| **v0.4.0** | 2025-10-07 | PR #51（`eval`，iOS + Web）+ PR #52（Android + `evalByCredential` + `credProps`）合入，维护者在 #31 结帖：「Added in #51, #52. Available starting at v0.4.0」 |
| **v0.4.1**（本仓） | — | 0.4.0 之上的 patch：Android JVM toolchain 修复、Expo SDK 范围收窄到 `>=53.0.0`（CHANGELOG） |
| v0.4.2 | 2026-08-05 | 仅修 Android `isSupported()` 没被调用的 bug（创建时在不支持设备上不抛 `NotSupportedError`）；与 PRF 无关但值得顺手升 |

PR #52 自述的支持矩阵：PRF `eval` / `evalByCredential` 在 iOS / Android / Web 均 ✅；`credProps` 在 iOS 仅预留类型。

### 2.2 本地源码核对（`node_modules/react-native-passkeys@0.4.1`）

**TypeScript 门面**（`src/index.ts`、`src/ReactNativePasskeys.types.ts`、`src/utils/prf.ts`）

- `create()` / `get()` 的 `request.extensions` 接受 `prf?: AuthenticationExtensionsPRFInputs`；源码注释写明「iOS: largeBlob (iOS 17+), prf (iOS 18+) · Android: prf · Web: largeBlob, prf」。
- 输入是 base64url 字符串（`AuthenticationExtensionsPRFValuesJSON`），`normalizePRFInputs` 在 Web 端转 ArrayBuffer，并按规范校验 `evalByCredential` 必须配 `allowCredentials` 且 key 必须命中。
- 输出 `clientExtensionResults.prf?: { enabled?: boolean; results?: { first: string; second?: string } }`，`first/second` 为 base64url。类型注释：「enabled … is only reported during registration and is not present in the case of authentication.」

**iOS**（`ios/ReactNativePasskeysModule.swift`、`ios/PasskeyDelegate.swift`、`ios/ReactNativePasskeys.podspec`）

- podspec `platform :ios, '15.0'`；PRF 代码全部包在 `if #available(iOS 18, *)` 内，低版本静默不设 `prf`（不抛错，返回结果里也没有 `prf` 字段）⇒ 调用方必须按 `clientExtensionResults.prf` 缺失来判断不支持，不能靠异常。
- 注册：`request.extensions.prf.eval` 有值 → `ASAuthorizationPublicKeyCredentialPRFRegistrationInput.inputValues(saltInput1:saltInput2:)`；没有 `eval` 但有 `prf` 对象 → `.checkForSupport`。回包 `enabled = credential.prf.isSupported`，`results` 只在 Apple 注册时真的给出 `first` 才有。
- 断言：`eval` → `ASAuthorizationPublicKeyCredentialPRFAssertionInput.inputValues`；`evalByCredential` → `.inputValues(_:perCredentialInputValues:)`，并校验 key 必须在 `allowCredentials` 里。只走 `ASAuthorizationPlatformPublicKeyCredentialProvider`（平台 passkey），**不走 SecurityKey provider**（硬件钥匙不在本库范围）。
- 只透出 `first/second` 两个 32 字节值（`SymmetricKey` 被序列化成 base64url 交回 JS）。注意这意味着密钥材料会过 JS 桥 —— 与 1464 D2「读助记词 / 加密 / 上传全在原生侧完成，JS 只见成功/失败」的约束冲突，见 §6.3。

**Android**（`android/build.gradle`、`android/src/main/java/expo/modules/passkeys/*.kt`）

- `minSdkVersion safeExtGet("minSdkVersion", 21)`；`isSupported()` 硬编码 `SDK_INT >= 28`。
- 实现是 **纯 JSON 透传**：`Gson().toJson(request)` → `CreatePublicKeyCredentialRequest(json)` / `GetPublicKeyCredentialOption(json)`，响应从 `BUNDLE_KEY_REGISTRATION_RESPONSE_JSON` / `BUNDLE_KEY_AUTHENTICATION_RESPONSE_JSON` 取回再 `Gson().fromJson`。`PasskeyOptions.kt` 定义了 `AuthenticationExtensionsPRFInputs { eval, evalByCredential }` 与 `AuthenticationExtensionsPRFOutputsJSON { enabled, results }`；`largeBlob` 在 Android 被注释掉。
- **依赖钉死**：`implementation "androidx.credentials:credentials:1.3.0-alpha01"` + `credentials-play-services-auth:1.3.0-alpha01`。对照 Jetpack 发行说明（<https://developer.android.com/jetpack/androidx/releases/credentials>）：
  - 1.3.0-alpha04（2024-05-14）Bug Fixes：「Support PRF creation for Android versions 13 and below.」
  - 1.3.0 stable 2024-10-02；1.5.0 2025-03-12；1.6.0 2026-04-08；文档当前推荐 1.7.0-alpha03。
  - ⇒ 0.4.1 自带的 alpha01 **早于**这条修复；Android ≤13 上的 PRF 注册是否可用取决于 Gradle 最终解析到哪个版本（有别的依赖拉高则取高版本；本仓 `apps/mobile` 是 CNG 预构建，未发现其他库声明 `androidx.credentials`，实际解析版本 **[未验证]**，需 `./gradlew :app:dependencies` 看）。稳妥做法是用 `patch-package` 或上游 PR 把这两条升到 ≥1.3.0 stable。

**结论**：库层 **不需要自写 Expo Module**。需要做的只有：(a) 升到 0.4.2；(b) 处理 Android 依赖版本；(c) 若坚持「密钥材料不过 JS」，则要在原生侧包一层（见 §6.3），那是对本库的 **替换** 而不是对 PRF 的补齐。

## 3. 平台支持矩阵

### 3.1 iOS（Apple 官方 API）

来源（Apple Developer Documentation，JSON 元数据 `introducedAt`）：
- `ASAuthorizationPublicKeyCredentialPRFAssertionInput`：iOS 18.0 / iPadOS 18.0 / Mac Catalyst 18.0 / macOS 15.0 / visionOS 2.0 —— <https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfassertioninput-swift.struct>
- `ASAuthorizationPublicKeyCredentialPRFRegistrationInput`（含 `checkForSupport` / `inputValues`）：同上版本 —— <https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfregistrationinput-swift.struct>
- `ASAuthorizationPublicKeyCredentialPRFRegistrationOutput`（含 `isSupported`）/ `…PRFAssertionOutput`：同上版本 —— <https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfregistrationoutput-swift.struct> · <https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfassertionoutput-swift.struct>

Apple 原文（PRF 输出类型页）：
> This object represents one or two SymmetricKey keys that are available anywhere the passkey is available for use. These are general purpose keys that you can use for application-specific needs, such as encryption of user data.
> Don't store or export these keys. Derive these keys only as the result of an assertion operation, and then discard them when the operation finishes.

Apple 原文（PRF assertion input 页）：
> Using the same input values with the same passkey produces the same SymmetricKey.

| iOS 版本 | 平台 passkey（iCloud Keychain / Apple Passwords） | 第三方 provider（1Password 等） | 备注 |
|---|---|---|---|
| ≤ 17.x | **不能**（API 不存在；本库 `#available(iOS 18, *)` 之外静默无 `prf`） | 不能 | 本仓 iOS deploymentTarget 16.4（`apps/mobile/ios/Podfile`），16.4–17.x 用户只能走密码腿 |
| 18.0–18.3 | 能，但 **hybrid（扫码跨设备）路径输出与本机不一致**（Apple 工程师确认是 bug） | 1Password：iOS 8.10.72 起支持（1Password 发布说明：「We've added PRF extension support for passkeys for iOS 18.」<https://releases.1password.com/ios/stable/>） | 用这段版本产出的密钥加密的数据，18.4 后可能解不开（论坛开发者反馈，无 Apple 迁移方案） |
| 18.4+ | 能；hybrid 不一致已修（Apple Systems Engineer：「Yes this was a bug … should be fixed in the current iOS 18.4 and macOS 15.4 betas.」<https://developer.apple.com/forums/thread/764730>） | 同上 | 仍有 iPhone→Mac、iOS 26→iOS 18.6 不一致报告（§4） |
| 26.x | 能 | 同上 | 与 18.6 设备互通存在报告的单向失败（§4） |

第三方 provider 的 iOS 入口：`ASPasskeyCredentialRequestParameters`（iOS 17.0+）有「Working with WebAuthn extensions」主题，含 `extensionInput` 与 `ASPasskeyAssertionCredentialExtensionInput` —— <https://developer.apple.com/documentation/authenticationservices/aspasskeycredentialrequestparameters>。具体 PRF 字段的 `introducedAt` 页面 JSON 未抓到，**[未验证]**（按 1Password 的发布说明推断为 iOS 18）。

### 3.2 Android（Credential Manager）

来源：
- Credential Manager 前置条件 <https://developer.android.com/identity/credential-manager/prerequisites>、FAQ <https://developer.android.com/identity/sign-in/credential-manager-faq>（「support for passkeys on Android 9 and higher」）、provider 指南 <https://developer.android.com/identity/sign-in/credential-provider>（「for credential providers … on Android devices that run Android 14 and higher」）
- Jetpack 发行说明 <https://developer.android.com/jetpack/androidx/releases/credentials>（1.3.0-alpha04「Support PRF creation for Android versions 13 and below」）
- Google 支持环境页 <https://developers.google.com/identity/passkeys/supported-environments>（「Passkeys are supported on devices that run Android 9 (API level 28) or higher」「Users can choose other password managers as its passkey providers in the System Settings on Android 14 or higher」）

Android 的 Jetpack 层对 PRF 没有任何专门 API：请求 / 响应都是 WebAuthn JSON 原样进出（本库也是这么用的），PRF 能不能用完全取决于 **provider**。Android 官方文档没有任何一页列出 provider 的 PRF 支持面，以下矩阵的 provider 列只能引厂商自家来源或标 [未验证]。

| Android 版本 | Google Password Manager（GMS 实现） | 第三方 provider | 备注 |
|---|---|---|---|
| < 9（API < 28） | 不能（无 passkey） | 不能 | 本库 `isSupported()` 直接 false |
| 9–13（API 28–33） | 能，但需 `androidx.credentials ≥ 1.3.0-alpha04`（发行说明原文）；本库钉 alpha01 ⇒ **要升依赖** | 不能（系统 provider 选择要 Android 14+） | 这一段只有 GPM 一条路 |
| 14+（API 34+） | 能（Chromium 跟踪 issue <https://issues.chromium.org/issues/40140659>；Chrome 平台状态「Support on Android depends on Android's WebAuthn library supporting it」<https://chromestatus.com/feature/5138422207348736>）。Google 没有一级文档明确写「GPM passkey 支持 PRF」，**[未验证]**，仅多方二级来源一致称支持 | 1Password Android 8.10.38 beta 起（1Password 官博 2024-07-18：「PRF support is available now in the latest 1Password for Android beta (8.10.38) and browser extension beta (2.26.1)」<https://1password.com/blog/encrypt-data-saved-passkeys>）；Bitwarden：GitHub 官方 discussion #13838 处于 engineering review，无 PRF 交付 <https://github.com/orgs/bitwarden/discussions/13838>；Samsung Pass **[未验证]**（只有二级来源称「注册时不报 `enabled`，下一次 get 才报」） | 用户在系统设置里把 provider 换成不支持 PRF 的，App 没法阻止，只能在注册回包里看 `enabled` |

### 3.3 Web 壳（顺带）

Chrome M116 默认开启 PRF（Chromium blink-dev「Intent to Ship: WebAuthn PRF extension」，正文 **[未验证]**：groups.google.com 本次抓不到；Chrome 平台状态页确认「Enabled by default」<https://chromestatus.com/feature/5138422207348736>）。1Password 浏览器扩展 2026-05 有一个 PRF 返回类型不合规的回归（1Password 社区，1Password 员工确认立单 FS-5593 <https://www.1password.community/developers-69/browser-extension-webauthn-prf-extension-not-spec-compliant-24672>），说明 provider 侧 PRF 实现仍不稳定。

## 4. 跨设备同步后 PRF 输出是否一致

### 4.1 厂商承诺

- Apple：「keys that are available anywhere the passkey is available for use」「Using the same input values with the same passkey produces the same SymmetricKey」（§3.1 引文）。passkey 本身经 iCloud Keychain 端到端加密同步：「Passkeys sync across a user's devices using iCloud Keychain. iCloud Keychain is end-to-end encrypted with strong cryptographic keys not known to Apple」<https://support.apple.com/en-us/102195>。
- Google：「Passkeys in the Google Password Manager are always end-to-end encrypted: When a passkey is backed up, its private key is uploaded only in its encrypted form」<https://security.googleblog.com/2022/10/SecurityofPasskeysintheGooglePasswordManager.html>；「Once they're saved, they'll automatically sync across your devices」<https://blog.google/innovation-and-ai/technology/safety-security/google-password-manager-passkeys-update-september-2024/>。Google 没有一级文档说明 PRF 密钥随 passkey 同步后在新设备上输出一致，**[未验证]**。

### 4.2 Apple 的现场证据（Apple Developer Forums）

| 线程 | 现象 | Apple 回复 | 状态 |
|---|---|---|---|
| <https://developer.apple.com/forums/thread/764730>（2024-09 起） | 同一 passkey、同一输入，本机 assertion 与 hybrid（扫码）assertion 输出不同；iOS 18.0–18.3.1 / macOS 15.0–15.3 | Apple Systems Engineer（Accepted Answer）：「Yes this was a bug. The PRF values returned over hybrid should match the ones returned locally for the same input. This issue should be fixed in the current iOS 18.4 and macOS 15.4 betas.」 | 18.4 修复；开发者追问「18.0–18.3 期间用错值加密的数据怎么迁移」无 Apple 回答；2025-04 仍有开发者报复现（FB22434584） |
| <https://developer.apple.com/forums/thread/774111>（2025-02） | 同上（Chrome hybrid vs 平台 vs Safari） | 无 Apple 回复 | 开发者 2025-03 称新版已修 |
| <https://developer.apple.com/forums/thread/774112>（2025-02） | Safari 18.0.1–18.4 的 hybrid 流程 `prf.enabled=false` | 无 Apple 回复 | 2025-04 仍未解决（开发者报告） |
| <https://developer.apple.com/forums/thread/822523>（2026-04 起） | **同一 passkey 经 iCloud 同步到第二台设备后，同一 salt 输出不同**；单设备内部稳定。开发者补充：iPhone↔iPhone 在 18.4+ 已一致；iPhone→Mac 不一致、Mac→iPhone 一致；**iOS 26.5.2 创建的 passkey 在 iOS 18.6.2 设备上算不出同一输出，反向可以，SE 升到 26 后一致**；1Password 的 passkey 跨设备一致 | Apple Engineer：「should not happen」，要求核对 salt / 数据并通过 Feedback Assistant 提交 sysdiagnose | **无修复版本号、无 bug 号**（截至线程最后更新 2026-07） |

读法：Apple 的 PRF 实现的「同 passkey 同输出」在 **同 OS 大版本、同设备类型** 上成立；**混 OS 版本（26 ↔ 18.x）、iPhone ↔ Mac** 的一致性截至本文日期仍是开放问题，且 Apple 没有给出任何迁移 / 检测 API。对「换机恢复」场景，这意味着：旧机 iOS 18.6 + 新机 iOS 26 的用户有被锁在云备份外的真实风险。

### 4.3 Google / 第三方

- GPM：无一级来源，**[未验证]**。Apple 线程 822523 中开发者称 1Password 跨设备一致，这是第三方 provider 自带 PRF 密钥同步的旁证（1Password 自己实现 PRF，不依赖 OS 的 hmac-secret 存储）。
- 规范层面（§1）：PRF「associated with the current credential for the lifetime of the credential」，但如何同步未规定；所以 **「只要 passkey 同步了 PRF 就一致」不是规范保证，只是各 provider 的实现选择**。

## 5. 丢 passkey 的恢复故事

PRF 输出是 **不可导出** 的（Apple：「Don't store or export these keys」），加密信封的 KEK 只存在于「能对该 passkey 做 assertion」这件事里。所以恢复能力 = passkey 的恢复能力：

| 场景 | iCloud Keychain | Google Password Manager | 结果 |
|---|---|---|---|
| 换同生态新机 | 登录 Apple Account + iCloud Keychain 自动同步 | 登录 Google 账号 + 「either your Google Password Manager PIN, or the screen lock for your Android device」<https://blog.google/innovation-and-ai/technology/safety-security/google-password-manager-passkeys-update-september-2024/> | passkey 回来 ⇒ PRF 回来（受 §4 一致性问题约束） |
| 所有设备都丢 | 「Passkeys can be recovered through iCloud keychain escrow」<https://support.apple.com/en-us/102195>（需 Apple Account + 设备密码等 escrow 条件） | 「the user must provide the lock screen PIN, password, or pattern of another existing device that had access to those keys」<https://security.googleblog.com/2022/10/SecurityofPasskeysintheGooglePasswordManager.html>；全丢且无 PIN 的情况 Google 文档未覆盖 **[未验证]** | 有条件可恢复；条件不满足 = 永久丢失 |
| 换生态（iOS → Android 或反向） | iCloud Keychain passkey 不进 GPM | GPM passkey 不进 iCloud Keychain | **PRF 密钥随 passkey 一起留在原生态**。Android「Credential transfer」<https://developer.android.com/identity/sign-in/credential-transfer> 只覆盖 Android 内迁移，跨生态 passkey 导出标准（FIDO CXP）各家支持情况 **[未验证]**；即便导出了 passkey，PRF 密钥是否随行也无规范保证 |
| 账号被锁 / 被封 | 无 Apple Account ⇒ 无 iCloud Keychain | 无 Google 账号 ⇒ 无 GPM | 永久丢失 |
| 用户在 provider 里手动删了 passkey | 立即丢失 | 立即丢失 | 永久丢失 |
| 用了第三方 provider（1Password 等） | 跟随该 provider 的订阅 / 账号 | 同左 | 离开该 provider = 丢失；且 provider 的 PRF 实现自身有回归史（§3.3） |

结论：**PRF 腿不能取代手抄助记词**。它的恢复故事比密码腿更脆——密码腿只依赖「用户记得密码」+「云端文件还在」；PRF 腿依赖「passkey 还在 + 还在同一生态 + provider 在该设备上算得出同一输出」。1464 D2 已把手抄定为基线，这条不该动。

## 6. 对 SIGLA-1464 D2 的建议

### 6.1 v2 要不要用 PRF 替换密码腿：**不要替换**

理由按权重：
1. **一致性尚未收口**（§4.2 线程 822523）：Apple 工程师只说「不应发生」，没有修复版本；换机恢复恰恰是跨设备 / 跨 OS 版本场景，正中问题区。
2. **覆盖面**：iOS 16.4–17.x（本仓 deploymentTarget 16.4）全部不可用；Android ≤13 只有 GPM 一条路且要先升依赖；用户换成不支持 PRF 的 provider 时 App 无法干预。密码腿覆盖 100%。
3. **恢复故事更脆**（§5）。
4. **密钥过 JS**（§6.3）与 1462 / 1464「加密在 Rust 核心、JS 不见秘密」冲突，现成库拿不到「原生到原生」的 PRF 输出。

### 6.2 可以做的形态：作为「第三条腿」并行，而非替换

如果 v2 想要「无密码云备份」的体验，建议形态：

- 状态机加一个 `prfBacked`，与 `manualVerified` / `cloudBacked` 并列；`isBackedUp` 的判定 **不把 `prfBacked` 单独算数**（即 `prfBacked` 只能作为 `manualVerified` 之外的加法，不能成为唯一备份）。这直接对应 D4「资金入口硬门」——不能让一个可能解不开的信封独自撑起收款资格。
- 准入条件（全部满足才允许建 PRF 信封）：
  1. 平台：iOS ≥ 18.4（排除 18.0–18.3 的已知错值）；Android ≥ 14 或（Android 9–13 且解析到 `androidx.credentials ≥ 1.3.0`）；
  2. 注册回包 `clientExtensionResults.prf.enabled === true`；
  3. **立刻做一次 assertion 回读**，拿到 `results.first` 后再用它封装 seed；若注册时已给 `results`，仍以 assertion 结果为准（规范允许注册时无输出，Apple 要求「Derive these keys only as the result of an assertion operation」）；
  4. 信封自描述里记 `kind: "prf"`、credentialId、`rpId`、创建设备 OS 版本（供以后排查 §4 类问题）。
- 用 `eval.first` 固定为应用级常量 + per-user salt（信封里明文存 salt），`eval.second` 留作密钥轮换（规范的设计意图）。
- 信封内层仍走 Rust 核心的 AEAD（XChaCha20-Poly1305 / AES-256-GCM 同 D2），PRF 输出只当 KEK 输入，经 HKDF 派生，不直接当 AEAD key。
- 恢复流程：列出云端清单 → 若信封 `kind: "prf"`，先 `get()` 带 `evalByCredential[credentialId]`，拿不到 `results` 或解密失败 ⇒ 明确提示「此备份依赖的 passkey 在本设备不可用」，并引导走助记词 / 密码信封。

### 6.3 工程落点与风险

- 库：升 `react-native-passkeys` 到 0.4.2；Android 依赖升到 ≥ 1.3.0（patch 或上游 PR）；不需要自写 Expo Module **来补 PRF**。
- 但 PRF 输出以 base64url 字符串经 Expo 桥进 JS（iOS `first.serialize()`、Android JSON）——这与 D2「JS 只见成功 / 失败 / 备份时间」矛盾。两条路：
  - (a) 接受 PRF 腿的 KEK 材料短暂过 JS（32 字节 PRF 输出，不是 seed 本身），用后立即丢弃；安全性低于 Rust 一处封装，审计包要单列；
  - (b) 自写一层原生模块：直接调 `ASAuthorizationPlatformPublicKeyCredentialProvider`（iOS 18 API 已齐全，见 §3.1）与 `CredentialManager`，在原生侧把 PRF 输出直接喂给 Rust 核心，JS 只拿状态。这是「为了不让密钥过 JS」而自写，不是「为了 PRF」而自写；工作量 ≈ 把 react-native-passkeys 两端各 ~300 行 Swift/Kotlin 抄一遍并接 FFI。
  - 若走 (a)，建议 v2 先用它验证产品价值，再决定是否投 (b)。
- 测试：必须有真机矩阵（iOS 18.4+、iOS 26、Android 14 GPM、Android 13 GPM），且覆盖「A 机注册 → B 机 assertion 对比输出」；Simulator 的 passkey 行为不能代表 iCloud 同步。
- 没有 PRF 的 provider（Bitwarden、Samsung Pass 等）不是错误，是正常路径：`enabled !== true` 时 UI 回退到密码腿，不报错。

### 6.4 一句话

v2 可以把 PRF 作为可选的第三条备份腿试水，但 **不能替换密码腿、更不能替换手抄**；在 Apple 收口跨版本一致性之前，PRF 腿在 iOS 上应标「实验性」且不得单独满足资金硬门。

## 附：来源清单

一级：
- W3C WebAuthn L3 §10.1.4 — <https://w3c.github.io/webauthn/#prf-extension>
- Apple API 文档 — PRFAssertionInput / PRFRegistrationInput / PRFRegistrationOutput / PRFAssertionOutput / ASPasskeyCredentialRequestParameters（URL 见 §3.1）
- Apple 安全说明 — <https://support.apple.com/en-us/102195>
- Apple Developer Forums（含 Apple 工程师回复）— 764730 · 782466 · 822523；（无 Apple 回复）774111 · 774112
- Android Jetpack `credentials` 发行说明 — <https://developer.android.com/jetpack/androidx/releases/credentials>
- Android Credential Manager — prerequisites / FAQ / credential-provider / credential-transfer（URL 见 §3.2、§5）
- Google passkeys 支持环境 — <https://developers.google.com/identity/passkeys/supported-environments>
- Google Security Blog 2022-10 — <https://security.googleblog.com/2022/10/SecurityofPasskeysintheGooglePasswordManager.html>；Google Blog 2024-09 — <https://blog.google/innovation-and-ai/technology/safety-security/google-password-manager-passkeys-update-september-2024/>
- Chromium — <https://chromestatus.com/feature/5138422207348736> · <https://issues.chromium.org/issues/40140659>
- react-native-passkeys — 本地 `node_modules/react-native-passkeys@0.4.1` 源码；GitHub issue #31、PR #51、PR #52、releases v0.4.0 / v0.4.2
- 1Password — 官博 <https://1password.com/blog/encrypt-data-saved-passkeys>；iOS 发布说明 <https://releases.1password.com/ios/stable/>；社区（员工回复）<https://www.1password.community/developers-69/browser-extension-webauthn-prf-extension-not-spec-compliant-24672>
- Bitwarden — <https://github.com/orgs/bitwarden/discussions/13838>

未拿到一级来源、本文标 [未验证] 的点：GPM 对 PRF 的官方支持声明与跨设备一致性；Samsung Pass 的 PRF 行为；Apple 第三方 provider PRF 字段的 `introducedAt`；Chromium blink-dev Intent to Ship 正文；本仓 Android 实际解析到的 `androidx.credentials` 版本；跨生态 passkey 导出（CXP）对 PRF 密钥的处理。
