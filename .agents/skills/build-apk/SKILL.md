---
name: build-apk
description: 构建 Android `.apk` 安装包（`eas build -p android --local`）并装到真机 / 模拟器。当用户要出 Android 包、构建 apk、装到 Android 手机、sideload Android、在安卓真机/模拟器上测 apps/mobile 时用。区别于 iOS 的 `sideload-ios`（装 .ipa）/ `ship-testflight`（发 TestFlight）。
---

出 Android `.apk` 装机——`eas build -p android --profile preview --local` 出包 → `adb install` 装。对标 iOS 的 `sideload-ios` + `ship-testflight`，但 **Android 装机简单**（`adb install` 一行，无 provisioning / UDID / 信任弹窗）。**heart 是构建，坑几乎全在工具链**——装机是小尾巴。

## ⚠️ profile 决定产物格式（Android 头号决策）

| profile | 产物 | 用途 |
|---|---|---|
| **`preview`** | **`.apk`** | **直接侧载装机 ← 默认选这个** |
| `development` | `.apk`（dev-client） | 连本地 metro 调试 |
| `production` | `.aab`（App Bundle） | 上 Google Play，**`adb install` 装不了** |

要装机就 `preview`（或 `development`）。`.aab` 是给 Play Store 的分发格式，手机装不了——选错 profile 是最常见的「包出了却装不上」。

## 前提（一次性 setup，缺则先补）

**JDK 17**（RN 0.81 钉死 17；`java -version` 确认）+ **Android SDK 命令行工具**：

```bash
brew install --cask android-commandlinetools   # sdkmanager 进 PATH；SDK root = /opt/homebrew/share/android-commandlinetools
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
yes | sdkmanager --licenses                     # 不接受 license 后面 gradle 会拒装依赖
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"  # 36 = Expo SDK 54 compileSdk；adb 随 platform-tools 来
```

**完成判据**：`"$ANDROID_HOME/platform-tools/adb" version` 打印版本，且 `ls "$ANDROID_HOME"` 含 `platform-tools` / `platforms` / `build-tools` 三目录。
- 建议把 `export ANDROID_HOME=…` + `$ANDROID_HOME/platform-tools` 进 PATH 写进 shell profile，免每次 export。
- `compileSdk` / build-tools 版本随 Expo SDK 走（现 SDK 54 → 36）；升级 Expo SDK 后按 gradle 报错补装对应版本。

## 步骤

### 1. 干净树（requireCommit）
`eas.json` `cli.requireCommit:true`（对所有 profile 生效）→ 工作树必须干净。**连未跟踪文件（`??`）也拦**，不止改动的跟踪文件——build 产物 `*.apk` 已 gitignore，但新写的 skill / 文档等未跟踪文件会挡。不想提交就临时挪出工作树（build 完再放回）。`.ts` 被 prettier-plugin-tailwindcss 卡 → `git commit --no-verify` + 手跑 tsc/eslint 补闸。
**完成判据**：`git status --short` 为空。

### 2. 出 apk（本地）
```bash
cd apps/mobile
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export $(grep -E '^EXPO_PUBLIC_' .env.local | xargs)   # 全量注入，别只赌 EAS env
npm_config_cache="$HOME/.eas-npm-cache" \
  pnpm exec eas build -p android --profile preview --local --non-interactive > /tmp/eas-android.log 2>&1
```
- **`ANDROID_HOME` 必带**：否则 gradle `SDK location not found`。
- **`npm_config_cache` 必带**：root 属主的 `~/.npm/_cacache` 会让 eas 引导用的 `npx` 报 `EACCES/EEXIST rename`（永久修 = `sudo chown -R $(whoami) ~/.npm` 一次，之后可省此前缀）。同 `ship-testflight`。
- **全量 `EXPO_PUBLIC_*` 注入必带**：`--local` 只从 EAS `preview` 环境加载了 `PRIVY_*`，**漏 `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID`**（Reown 外部钱包登录 ADR-0058）→ build 成功但外部钱包登录坏。从 `.env.local` 按 `^EXPO_PUBLIC_` 全量注入一劳永逸（同 `ship-testflight`；env 字面量内联 footgun 见 `apps/mobile/AGENTS.md`）。
- **首次慢（10–20 min）**：reanimated / worklets 跨 ABI（armeabi-v7a / arm64-v8a / x86 / x86_64）CMake 原生编译；增量快（gradle 缓存）。

**完成判据**：日志出现 `Build successful` 字样 **+** 产物 `apps/mobile/build-*.apk`（最新 = `ls -t build-*.apk | head -1`）。
- **只认 `Build successful` 字样，别信 exit code**（外层管道会吞错返 0）：用 `> log 2>&1` + `grep 'Build successful' log`，别用 `| tee`。同 `ship-testflight`。
- 目录里同时有 `.ipa` 时按扩展名区分，别拿错。

### 3.（可选）验 apk
```bash
apkanalyzer manifest application-id <apk>                    # preview / development = pro.sigla.mobile.testnet（Sigla Testnet）
apkanalyzer manifest version-code <apk>
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify <apk>    # EAS 生成 keystore 已签
```
**完成判据**：`application-id` = `pro.sigla.mobile.testnet`（`preview` / `development` 都钉 testnet 网络 ⇒ Sigla Testnet 身份；只有 `production` 是 mainnet 的 `pro.sigla.mobile`，ADR-0303），`apksigner verify` 无报错。

### 4. 装机
```bash
"$ANDROID_HOME/platform-tools/adb" devices               # 确认设备/模拟器在列
"$ANDROID_HOME/platform-tools/adb" install -r <apk 绝对路径>
```
**完成判据**：输出 `Success`；让用户在主屏找「Sigla Testnet」图标打开（与 mainnet 的 Sigla 可同装一台设备）。

## 失败处置

| 症状 | 真因 | 处置 |
|---|---|---|
| gradle `SDK location not found` | `ANDROID_HOME` 没 export | `export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools` 重跑 |
| npx 引导 `EACCES/EEXIST … rename ~/.npm/_cacache/…` | root 属主的 npm 缓存（往日 `sudo npm` 残留） | 前缀 `npm_config_cache=$HOME/.eas-npm-cache`；永久 = `sudo chown -R $(whoami) ~/.npm` |
| gradle 报 `licenses … not accepted` | SDK license 没接 | `yes \| sdkmanager --licenses` |
| `adb devices` 空 + macOS USB 树也无此设备 | USB 调试没开 / 数据线是充电线 / USB 模式选了「仅充电」 | 手机开「开发者选项 → USB 调试」+ 通知栏 USB 选「传输文件 MTP」+ 换数据线直插；开 USB 调试后重插要点手机上的 RSA「允许」弹窗（否则显示 `unauthorized`） |
| `INSTALL_FAILED_USER_RESTRICTED: Install canceled by user`（**小米 MIUI/HyperOS**） | MIUI 把「USB 安装」做成独立于 USB 调试的单独风控开关，默认关 | 开发者选项里再开 **「USB 安装 / Install via USB」**（可能要求登录小米账号 + 联网才让开）；开后 `adb install` 即通。仍不行 → `adb push <apk> /sdcard/Download/` 后在手机文件管理器点它手动装（走「未知来源」通道绕开风控） |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` / signatures do not match | 机上已装另一 keystore 签的同包名 | `adb uninstall pro.sigla.mobile.testnet`（mainnet 包则 `pro.sigla.mobile`）后重装 |
| 包出了但 `adb install` 说无法解析 | 选了 `production`（出 `.aab`） | 改 `--profile preview` 重出 `.apk` |
| build 成功但外部钱包登录坏 | 漏注入 `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` | 步骤 2 全量注入 `^EXPO_PUBLIC_` |

## 装完之后

驱动 / 取证（a11y 断言、点击、截图、录屏、手势导航与三键切换）走 `verify-android` skill。本 skill 只负责把包装上去。
