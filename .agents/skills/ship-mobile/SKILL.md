---
name: ship-mobile
description: 为 Herdbeat 出 Android APK 并装真机、在 iPhone 上跑原生开发构建、评估 iOS .ipa 侧载和 TestFlight。当用户要出安卓包、sideload Android、装到 iPhone、发 TestFlight、问手机能不能分发，或排查 `expo run:android` / `expo run:ios` / gradle 出包失败时使用。当前仓库没有 eas.json、EAS 项目、分发证书或 TestFlight 记录，本 skill 会明确区分「今天能跑通」和「只是准备步骤」，不会把未配置的分发链路写成已可用。
---

# 手机出包、真机安装与 TestFlight 准备

`apps/mobile` 是可运行的原生 Expo 工程（SDK 57、RN 0.86.3）。**原生构建今天可用；商店/测试分发链路尚未配置。** 任何「已经能发 TestFlight」的说法都不成立，除非下面「缺口」表被实际补齐并有构建证据。

共享的隔离 core、证据格式和清理纪律见 [`docs/agents/acceptance.md`](../../../docs/agents/acceptance.md)；产品行为和真机验收场景见 [README.md](../../../README.md)「手机查看与接管」「手机待处理事项与加密推送」。

## 1. 当前能力与缺口

| 路径                | 今天能做什么                                                                                   | 缺口                                                                                                                     | 状态                 |
| ------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Android release APK | `expo prebuild` + `gradlew :app:assembleRelease` 出可安装 APK                                  | 只有 debug keystore 签名，不能对外分发；未上架 Play                                                                      | 本地实测通过         |
| Android 真机安装    | `adb devices` + `adb install -r`                                                               | 当前环境没有连接的 Android 设备，未实测安装                                                                              | 命令可用，设备未验证 |
| Android 开发构建    | `pnpm --filter @herdbeat/mobile android --device`（debug，需 Metro）                           | 需要设备和 adb                                                                                                           | 未实测               |
| iOS 模拟器          | `expo run:ios` 生成工程并用模拟器运行                                                          | 当前未跑模拟器构建                                                                                                       | 未实测               |
| iOS 真机开发构建    | `expo run:ios --device` 直接编译并安装到 USB 设备                                              | 需要 Apple 开发团队、设备 UDID/信任、Xcode 登录；本机未实测                                                              | 未实测               |
| iOS `.ipa` 侧载     | 解包 `.ipa` 的 `Payload/*.app` 后，`xcrun devicectl device install app` 可安装该 `.app` bundle | `devicectl` 不接受 `.ipa`；仓库也没有 archive/export 脚本或 distribution provisioning profile，**产不出可分发的 `.ipa`** | 仅有解包加装机命令   |
| TestFlight          | 无                                                                                             | 无 eas.json、无 EAS 项目、无 App Store Connect App 记录、无 ASC API Key、无 distribution 证书                            | **不可发布**         |

固定身份（来自 `apps/mobile/app.json` 和 prebuild 结果）：

- 显示名 `Herdbeat`，slug/scheme `herdbeat`。
- iOS bundle id 与 Android applicationId 都是 `pro.sigla.herdbeat`。
- 版本 `0.0.0`；Android `versionCode 1`。
- Android `compileSdk 36`、`targetSdk 36`、`minSdk 24`（RN 0.86.3 的 `gradle/libs.versions.toml`）。
- iOS 部署目标 `16.4`（prebuild 生成）。
- 架构：`arm64-v8a`、`x86_64`（`expo-build-properties` 的 `android.buildArchs`）。

**`pro.sigla.herdbeat` 是现有应用标识，不代表仓库里已有对应签名身份、App Store Connect 记录或 Expo 项目。** 使用前先确认标识归属和 Apple 团队，不要另建账号或改标识来绕过。

## 2. 前置条件

在仓库根目录逐项确认。缺失的条件写进未验证范围，不要跳过。

```sh
node --version                                  # >= 24
pnpm --version                                  # 10.34.3
java -version                                   # 必须是 17
echo "${ANDROID_HOME:-<unset>}"                 # 指向 Android SDK 根
"$ANDROID_HOME/platform-tools/adb" version
"$ANDROID_HOME/cmdline-tools/latest/bin/apkanalyzer" --version
xcodebuild -version                             # iOS 构建必需
pod --version                                   # CocoaPods，iOS 必需
xcrun devicectl --version                       # 真机安装
```

Android 工具链版本由 RN 0.86.3 和 Expo SDK 57 决定：

```sh
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" \
  "ndk;27.1.12297006" "cmake;3.22.1"
yes | sdkmanager --licenses
```

- `compileSdk 36` 缺平台目录时 gradle 报 `failed to find target with hash string 'android-36'`。
- NDK 固定 `27.1.12297006`；CMake 3.22.1 用于 `expo-libghostty` 原生编译。
- macOS 用 Homebrew 装命令行工具时 SDK 根通常是 `/opt/homebrew/share/android-commandlinetools`。`ANDROID_HOME` 没有默认值，每次构建都要显式导出。
- `apps/mobile/android/local.properties` 由 prebuild 生成，已被 `.gitignore` 忽略；不要提交本机 SDK 路径。

iOS 侧还需要（仓库外条件）：

- Xcode 完整安装并接受许可：`sudo xcodebuild -license accept`。
- Apple 开发团队（`DEVELOPMENT_TEAM`）和该团队下的 `pro.sigla.herdbeat` App 记录。prebuild 生成的工程**没有写死团队**，首次 `expo run:ios` 会要求登录/选团队。
- 真机已 USB 连接、解锁并「信任此电脑」。安装开发构建时设备 UDID 必须被开发证书覆盖；个人免费团队签名 7 天过期。
- TestFlight 还需要付费 Apple Developer Program 团队、App Store Connect 权限和 distribution 证书/描述文件；FCM 推送还需要 Firebase 项目。

## 3. Android：出 release APK 并安装

### 3.1 准备构建产物

```sh
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` 不能省。跳过时 Metro 打包会失败：

```text
Android Bundling failed
Error: Unable to resolve module @herdbeat/terminals/contract
```

原因：`contexts/terminals` 等 workspace 包的 `exports` 指向 `dist/*.js`，没有构建就没有该文件。这不是缓存问题，清 Metro 缓存无用。

### 3.2 生成原生工程

```sh
cd apps/mobile
pnpm exec expo prebuild --platform android --no-install
```

- `android/` 被 gitignore；每次干净 worktree 都要重新生成。
- `--no-install` 只生成工程；依赖已经由根目录 `pnpm install` 安装。
- 生成结果里的 `pro.sigla.herdbeat`、`versionCode 1`、`versionName "0.0.0"` 应与 `app.json` 一致。
- 开发构建可以直接用 `pnpm --filter @herdbeat/mobile android --device`，它包含 prebuild、Ghostty 库下载和安装，但出的是 debug 包并依赖 Metro。

### 3.3 编译 release APK

```sh
cd apps/mobile/android
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export ANDROID_SDK_ROOT="$ANDROID_HOME"
./gradlew :app:assembleRelease
```

产物：`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`。

完成判据：

```sh
APK=apps/mobile/android/app/build/outputs/apk/release/app-release.apk
"$ANDROID_HOME/cmdline-tools/latest/bin/apkanalyzer" apk summary "$APK"
# pro.sigla.herdbeat	1	0.0.0
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --print-certs "$APK"
```

`apksigner` 会输出 `CN=Android Debug`。**prebuild 模板把 release 也指向 debug signingConfig，所以这个 APK 只可用于自测侧载，不能上架、也不能作为对外发布物。** 要分发必须另行配置 upload/release keystore 并妥善保管，当前仓库没有该配置。

首次构建约 3–5 分钟（两个 ABI 的 CMake 原生编译），增量会走 gradle 缓存。日志只认 `BUILD SUCCESSFUL`，不要只看退出码。

### 3.4 安装到设备

```sh
"$ANDROID_HOME/platform-tools/adb" devices -l
"$ANDROID_HOME/platform-tools/adb" install -r "$APK"
```

完成判据：`adb devices` 恰好列出目标设备且状态为 `device`，安装输出 `Success`，主屏出现 `Herdbeat`。

- 设备列表为空：开「开发者选项 → USB 调试」，换数据线，USB 模式选「传输文件」；重插后点手机上的 RSA 授权弹窗。
- 小米/MIUI：还要单独开「USB 安装」。
- `INSTALL_FAILED_UPDATE_INCOMPATIBLE`：设备上有不同 keystore 签的同包名应用，先 `adb uninstall pro.sigla.herdbeat` 再装。
- 装完打开后连不上电脑：构建时的 `EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN` 必须是手机能访问的 HTTPS 账号服务，电脑已 `herdbeat login` 挂到同一账号且在线。

## 4. iOS：开发构建与侧载边界

### 4.1 今天可执行的构建路径

```sh
cd /path/to/herdbeat
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @herdbeat/mobile ios --device
```

该脚本先运行 `node scripts/prepare-ghostty.mjs ios` 下载并校验 Ghostty xcframework，再执行 `expo run:ios`。首次会生成 `ios/`、安装 Pods 并编译，耗时较长。

只验证工程生成而不编译：

```sh
cd apps/mobile
pnpm exec expo prebuild --platform ios --no-install
cd ios
xcodebuild -list -project Herdbeat.xcodeproj
```

预期列出 target/scheme `Herdbeat`、配置 `Debug`/`Release`。工程里 `PRODUCT_BUNDLE_IDENTIFIER = pro.sigla.herdbeat`，`IPHONEOS_DEPLOYMENT_TARGET = 16.4`，`CODE_SIGN_IDENTITY[sdk=iphoneos*] = "iPhone Developer"`，**没有 `DEVELOPMENT_TEAM`**——团队由 Xcode 登录账号或构建参数决定。

`expo run:ios` 支持仅编译不安装：

```sh
pnpm --filter @herdbeat/mobile exec expo run:ios \
  --configuration Release --device generic --output ./build
```

产物是未签名的 `.app`，**不能直接装到真机**。它的用途是确认 Release 编译链，不是分发。

### 4.2 有 `.ipa` 时的侧载

仓库目前**不产出 `.ipa`**。`xcrun devicectl device install app --help` 明确只接受 `.app` bundle；如果用户手上有已签名的 `.ipa`，先解包再装 `Payload` 里的 `.app`：

```sh
xcrun devicectl list devices
WORK=$(mktemp -d /tmp/herdbeat-ipa.XXXXXX)
unzip -q /absolute/path/app.ipa -d "$WORK"
APP=$(find "$WORK/Payload" -maxdepth 1 -name '*.app' -print -quit)
test -n "$APP"
xcrun devicectl device install app --device <Identifier> "$APP"
```

完成后删除 `$WORK`。直接对 `.ipa` 运行 `devicectl` 会报路径/包类型错误，不要把 `.ipa` 当作可安装 bundle。

完成判据：`devicectl` 输出 `App installed` 和 bundle id。以下条件缺一不可，缺任何一项都会装不上或启动即失败：

- 设备 UDID 已包含在该 `.ipa` 的 ad-hoc provisioning profile 中。
- 签名证书类型匹配（development 或 ad-hoc distribution）。
- 设备已解锁并保持亮屏；锁屏会报 `kAMDMobileImageMounterDeviceLocked`。
- 首次启动若提示「不受信任的开发者」，到「设置 → 通用 → VPN 与设备管理」信任对应开发者。

### 4.3 TestFlight：现在不可发布

缺失项逐条确认：

| 需要                        | 仓库现状                                             | 下一步（需用户/账号持有人授权）                         |
| --------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| `apps/mobile/eas.json`      | 不存在                                               | 新建 build/submit profile，明确 distribution 方式       |
| EAS 项目                    | 不存在；`app.json` 没有 `extra.eas.projectId`        | 由账号持有人创建/关联；不要擅自登录或建项目             |
| `eas-cli`                   | 未安装，`pnpm exec eas` 报 `Command "eas" not found` | 加为 devDependency 并锁版本                             |
| App Store Connect 记录      | 未配置，无 `ascAppId`                                | 用 `pro.sigla.herdbeat` 建 App 记录，确认标识归属       |
| distribution 证书与 profile | 无                                                   | Apple Developer 后台生成；本机当前没有可用分发证书      |
| ASC API Key                 | 无                                                   | App Store Connect → 集成 → 团队密钥；密钥只在仓库外保存 |
| 推送                        | 无 FCM 文件、无 EAS 项目 ID                          | 见第 5 节                                               |

在上述条件具备前，**不要运行 `eas submit`、不要上传到 App Store Connect、不要创建 Apple/Expo 账号**。准备阶段的命令形状（仅在补齐依赖和凭据后使用）：

```sh
pnpm --filter @herdbeat/mobile exec eas build -p ios --profile production
pnpm --filter @herdbeat/mobile exec eas submit -p ios --profile production --path /absolute/path/app.ipa
```

这两条命令今天会失败，因为 `eas-cli`、`eas.json` 和凭据都不存在。把失败原因如实写进报告，不要用 Xcode 手动 archive 冒充 TestFlight 链路，也不要把「构建成功」写成「已发布」。

## 5. 推送通知的构建缺口

README 要求为 Herdbeat 应用标识配置 APNs/FCM，并把项目 ID 写入 `extra.eas.projectId` 或构建时设置 `EXPO_PUBLIC_EAS_PROJECT_ID`。当前 `app.json`：

- 没有 `extra.eas.projectId`。
- 没有 `expo.android.googleServicesFile`。
- 只有 `expo-notifications` 插件，没有 APNs key 或 Firebase 配置。

因此现在出的 APK/开发构建可以安装、可以前台使用，但「登记加密提醒」拿不到 Expo 推送 token，后台通知不可用。补法是平台配置，不是改代码；需要账号持有人提供 APNs key、Firebase `google-services.json` 和 Expo 项目 ID，并设置 Companion 的 `HERDBEAT_EXPO_ACCESS_TOKEN`（如果项目启用了推送访问令牌）。

## 6. 实测证据（2026-11-24）

环境：macOS，Node v26.3.1，pnpm 10.34.3，Temurin JDK 17.0.19，Gradle 9.3.1，Xcode 26.5 (17F42)，Expo 57.0.34，Android SDK 根 `/opt/homebrew/share/android-commandlinetools`。

| 命令                                                      | 结果                                                                                                            |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                          | 通过，3.4s                                                                                                      |
| `pnpm exec expo config --type public`                     | 通过；`sdkVersion 57.0.0`，`pro.sigla.herdbeat`                                                                 |
| `pnpm exec eas config`                                    | 失败：`Command "eas" not found`                                                                                 |
| `pnpm exec expo prebuild --platform android --no-install` | 通过，生成 `apps/mobile/android`                                                                                |
| `./gradlew :app:tasks --offline`                          | `BUILD SUCCESSFUL`，19s                                                                                         |
| `pnpm build`                                              | 通过，12 个任务                                                                                                 |
| `./gradlew :app:assembleRelease`                          | 首次失败：`Unable to resolve module @herdbeat/terminals/contract`；跑 `pnpm build` 后 `BUILD SUCCESSFUL`，3m28s |
| `apkanalyzer apk summary app-release.apk`                 | `pro.sigla.herdbeat	1	0.0.0`，产物 47 MB                                                                      |
| `apksigner verify --print-certs app-release.apk`          | `CN=Android Debug`（仅自测）                                                                                    |
| `adb devices -l`                                          | 空列表，没有连接设备；安装未验证                                                                                |
| `pnpm exec expo prebuild --platform ios --no-install`     | 通过，生成 `ios/Herdbeat.xcodeproj`                                                                             |
| `xcodebuild -list -project Herdbeat.xcodeproj`            | 通过；scheme `Herdbeat`，Debug/Release                                                                          |
| `xcrun devicectl list devices`                            | 列出 1 台已配对 iPhone；未尝试构建或安装                                                                        |

日志保留在 `.scratch/herd-33/android-release.log`、`android-release2.log`、`pnpm-build.log`。

未验证：Android 真机安装与启动、iOS 真机/模拟器编译与安装、`.ipa` 生成、TestFlight 上传、推送投递。原因分别是无 Android 设备、未在本轮授权 Apple 签名/设备安装、仓库缺少分发配置。

## 7. 失败处置

| 症状                                                      | 真因                                   | 处置                                                             |
| --------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `SDK location not found`                                  | `ANDROID_HOME` 未导出或指向空目录      | 显式导出 SDK 根后重跑 gradle                                     |
| `Unable to resolve module @herdbeat/terminals/contract`   | workspace 包未构建                     | 根目录 `pnpm build`，再重跑 Metro/gradle                         |
| `No cached version of com.android.tools.lint:lint-gradle` | gradle 用了 `--offline` 且依赖未缓存   | 去掉 `--offline`，或先在线跑一次任务                             |
| `licenses ... not accepted`                               | Android SDK license 未接受             | `yes \| sdkmanager --licenses`                                   |
| `failed to find target with hash string 'android-36'`     | 缺 platforms 36                        | `sdkmanager "platforms;android-36"`                              |
| `adb devices` 显示 `unauthorized`                         | 手机未确认 RSA                         | 解锁手机，点「允许 USB 调试」后重插                              |
| `INSTALL_FAILED_USER_RESTRICTED`                          | MIUI 的 USB 安装开关未开               | 开发者选项开「USB 安装」；或 `adb push` 后手机文件管理器手动装   |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE`                      | keystore 或包名冲突                    | `adb uninstall pro.sigla.herdbeat` 后重装                        |
| iOS `No profiles for 'pro.sigla.herdbeat' were found`     | 未登录 Apple 团队/未建 App ID/描述文件 | 在 Xcode 登录团队并生成签名；没有团队就标为未验证                |
| iOS 设备不出现在 `devicectl`/Xcode                        | 未连 USB、未信任电脑、未配对           | 连接并信任后重跑                                                 |
| 真机启动提示「不受信任的开发者」                          | 开发证书未信任                         | 设置 → 通用 → VPN 与设备管理 → 信任开发者                        |
| `kAMDMobileImageMounterDeviceLocked`                      | 安装时手机锁屏                         | 解锁并保持亮屏后重装                                             |
| `eas: command not found`                                  | 仓库未装 eas-cli                       | 这是分发准备缺口，不要用全局未知版本顶替；先决定是否引入 eas-cli |
| 构建成功但推送登记失败                                    | 缺 Expo 项目 ID/FCM 配置               | 按第 5 节补平台配置；不要伪称推送可用                            |

## 8. 边界

- 本 skill 只做本地构建、安装和验证。**不执行上传、TestFlight 提交、商店发布或任何对外分发**，除非用户当轮明确授权并已备好凭据。
- 不创建 Apple、Expo、Firebase 账号，不下载/导出私钥，不把凭据写进仓库。
- 不修改 `apps/mobile/app.json` 的 `pro.sigla.herdbeat` 标识来「让构建通过」；标识变更需要产品与签名归属一起决策。
- 不改日常设备上的已有安装。需要清数据时先征得用户同意。
- `apps/mobile/android`、`apps/mobile/ios` 是可再生成目录，不提交；需要干净树时留给磁盘即可。
