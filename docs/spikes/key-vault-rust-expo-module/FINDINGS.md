# Spike：Rust 核心 + UniFFI + Expo Module 构建链（SIGLA-1472）

> 验证 SIGLA-1462 决议 D2 的唯一未实测前提：「Rust crate → UniFFI Swift / Kotlin 绑定 → Expo Module → `pnpm ios` / gradle / EAS」这条链在本仓（Expo SDK 57 / RN 0.86.3 / pnpm monorepo）能否跑通。
> 产物在分支 `spike/key-vault-rust-expo-module`，代码在 `apps/mobile/modules/sigla-key-vault/`（源码构建，二进制与生成物全部 gitignored）。
> 日期 2026-10-17，机器 macOS 26.6.2 / Apple Silicon / Xcode 26.6。

## 0. 结论（TL;DR）

**能跑通，D2 建议继续。** 最小路径全链绿：

| 环节 | 结果 |
|---|---|
| Rust `sign_typed_data`（k256 + alloy EIP-712 + zeroize） | ✅ 单测过；签名与 viem `signTypedData` **逐字节相同**，`verifyTypedData` 通过 |
| UniFFI 0.32 → Swift 绑定 + xcframework（device + simulator 两片） | ✅ 一次成功 |
| UniFFI 0.32 → Kotlin 绑定 + cargo-ndk `.so`（arm64-v8a + x86_64） | ✅ 一次成功 |
| Expo Module（`AsyncFunction` + `Uint8Array` 直传）被 SDK 57 autolinking 接入 | ✅ iOS `pod install` 自动发现 `SiglaKeyVault (0.1.0)`；Android `useExpoModules()` 自动接入，APK 含 `.so` + JNA |
| iOS 模拟器端到端：JS → Swift → Rust → 签名 → viem 校验 | ✅ `verified: true · sameAsViem: true`，原生往返 34 ms（§5） |
| Android 模拟器端到端：JS → Kotlin → JNA → Rust → 签名 → viem 校验 | ✅ 同一签名，`verified: true · sameAsViem: true`（§6） |
| EAS Build 装 Rust toolchain | 📝 spike 时未云端实跑（§7）→ ✅ SIGLA-1479 云端实测双端绿，五个不确定点结论见 §10 |

**不是「能不能」而是「代价多少」**：Rust 冷编译 ≈ 2.5 min/平台、xcodebuild / gradle 时长不变（Rust 产物只是多一个 vendored xcframework / 一组 jniLibs）；EAS 侧每次云构建要额外装 rustup + 冷编（估 4–6 min/平台，`cache.paths` 可压，未实测）。

## 1. 工具链版本（实测）

| 工具 | 版本 | 备注 |
|---|---|---|
| rustc / cargo | **1.99.1**（2026-10-13 stable） | 本机原 1.84.0，`rustup update` 升的。alloy 1.7 MSRV 1.81、cargo-ndk MSRV 1.73，1.84 理论够用但没回头验证——crate `rust-version = "1.85"` 是保守值 |
| rustup | 1.29.1 | |
| cargo-ndk | **4.1.2** | `cargo install cargo-ndk`，源码编 ~1 min |
| uniffi | **0.32.2** | proc-macro 模式（无 UDL），library mode 生成绑定；`bindings_contract_version = 30` |
| k256 | 0.13.4 | 刻意钉 0.13 与 alloy 共用同一份 `elliptic-curve` / `ecdsa`，不上 0.14（会双份） |
| alloy-primitives / alloy-dyn-abi | 1.7.3 | `eip712` feature 给 `TypedData::eip712_signing_hash()` |
| zeroize | 1.x | `Zeroizing<Vec<u8>>` 包私钥；k256 `SigningKey` 自带 `ZeroizeOnDrop` |
| Xcode / Swift | 26.6 / **Swift 6.3.3** | UniFFI 生成的 Swift 在 Swift 6 工具链下**零警告零改动**编过；pod 未设 `swift_version`，跟随 ExpoModulesCore（Swift 5 language mode），**未开 Swift 6 strict concurrency**——生成物是自由函数 + `Data`，开了也不该有 Sendable 问题，但没验 |
| Kotlin | **2.1.20**（RN 0.86.3 `gradle/libs.versions.toml` 钉的） | 🔴 票面写的 2.0.21 是旧数据。UniFFI Kotlin 绑定只依赖 JNA（`net.java.dev.jna:jna:5.17.0@aar`），**不需要** kotlinx-coroutines（无 async 函数时不引用） |
| Android NDK | 28.2.13676358（本机 `ls ndk \| sort -V \| tail -1`）| EAS 镜像是 **r27b (27.1.12297006)**；`cargo ndk -P 24` 对齐 minSdk 24 |
| JDK | 17.0.15 (Homebrew) | |
| create-expo-module | latest（2026-10） | `--local --features AsyncFunction -p apple android` 生成骨架 5 秒 |

## 2. 最小路径与每步耗时

全程 **≈ 40 min 墙钟**（含两次并行编译互相抢 CPU）。单步：

| # | 步骤 | 耗时 | 坑 |
|---|---|---|---|
| 0 | 环境盘点 | 1 min | 本机 cargo-ndk / Android target 都没有；`ANDROID_HOME` 未设 |
| 0' | `rustup update stable` + 4 个 target + `cargo install cargo-ndk` | **~3.5 min** | 后台跑，与写代码并行 |
| 1 | `npx create-expo-module@latest --local` | 5 s | 全部 flag 非交互（`--name SiglaKeyVault --package pro.sigla.keyvault -p apple android --features AsyncFunction --package-manager pnpm`）。生成物没有 `package.json`，autolinking 只认 `expo-module.config.json`，实测够用 |
| 2 | 写 crate + `cargo test --release`（host，冷编） | **80 s** | 一次编过；anvil #0 私钥 + HL `ApproveAgent` fixture |
| 2' | Node 侧 viem 交叉校验（`verifyTypedData` + 自签对拍） | 1 s | `ok: true, viemSigEqual: true` |
| 3a | `build-ios.sh`：2 target 冷编 + bindgen + `-create-xcframework` | **2 min 26 s** cargo + ~1 min bindgen 自身编译 + 2 s xcodebuild（与 3b 并行，墙钟 5.7 min） | 见 §4 ① ② |
| 3b | `build-android.sh`：cargo-ndk 2 ABI + Kotlin bindgen | 2 min 40 s + 1 min 09 s（第二 ABI）（墙钟 5.7 min） | NDK 自动探测；`-P 24` |
| 4 | Swift / Kotlin / TS 壳 | 5 min（手写） | `Data` ↔ `Uint8Array`、`ByteArray` ↔ `Uint8Array` 都是 expo-modules-core 内建转换（SDK 50+），零胶水 |
| 5a | `expo prebuild --platform ios` + `pod install` | 4 s + **65 s** | `Installing SiglaKeyVault (0.1.0)` 自动出现；CocoaPods 对 library 型 xcframework 走它自带的 `*-xcframeworks.sh` 拷贝脚本 |
| 5b | `xcodebuild` Debug（dev-slot `--build`，全工程冷编） | **15.5 min**（与 gradle 并行） | 与引入前的冷编时间同量级，Rust 侧零增量（已预编成 `.a`） |
| 5c | 模拟器端到端 | 见 §5 | 第一次红屏是 worktree 缺 `.env.local`（与 spike 无关） |
| 6a | `expo prebuild --platform android` | 3 s | |
| 6b | `./gradlew :app:assembleDebug`（全工程冷编） | **18.5 min**（与 xcodebuild 并行） | 第一次失败：`SDK location not found`（本机没设 `ANDROID_HOME`），加 env 重跑 |
| 7 | tsc / eslint | 2 min | eslint 三处红：`import-x/no-default-export`（Expo 模板用 default export，改具名）、plugin 的 `eslint-disable` 要配对 `eslint-enable`、`JSON.stringify` replacer 的 `any` |

## 3. 落地形状（可直接当实现票的骨架）

```
apps/mobile/modules/sigla-key-vault/
├── expo-module.config.json        # platforms: apple + android（autolinking 唯一依据）
├── .gitignore                     # rust/target/ · ios/*.xcframework · ios/generated/ · android/jniLibs · android/.../core/
├── rust/
│   ├── Cargo.toml / Cargo.lock    # crate-type = [staticlib, cdylib, lib]；[[bin]] uniffi-bindgen
│   ├── uniffi.toml                # swift ffi_module_name=SiglaKeyVaultFFI；kotlin package pro.sigla.keyvault.core
│   ├── uniffi-bindgen.rs          # fn main() { uniffi::uniffi_bindgen_main() }
│   ├── src/lib.rs                 # #[uniffi::export] sign_typed_data / address_of；#[derive(uniffi::Error)]
│   ├── fixtures/approve-agent.json
│   └── scripts/
│       ├── build-ios.sh           # cargo ×2 target → bindgen swift → headers/module.modulemap → -create-xcframework
│       ├── build-android.sh       # cargo ndk -t arm64-v8a -t x86_64 -P 24 -o jniLibs → bindgen kotlin
│       └── eas-build-pre-install.sh  # EAS 钩子候选（未接线，见 §7）
├── ios/
│   ├── SiglaKeyVault.podspec      # vendored_frameworks = SiglaKeyVaultCore.xcframework；source_files = *.swift + generated/*.swift
│   ├── SiglaKeyVaultModule.swift  # AsyncFunction("signTypedData") { (pk: Data, json: String) throws -> Data in try signTypedData(...) }
│   └── generated/ (gitignored)    # SiglaKeyVaultCore.swift + headers/{SiglaKeyVaultFFI.h, module.modulemap}
├── android/
│   ├── build.gradle               # + implementation "net.java.dev.jna:jna:5.17.0@aar"
│   └── src/main/java/pro/sigla/keyvault/SiglaKeyVaultModule.kt   # AsyncFunction { pk: ByteArray, json: String -> signTypedData(pk, json) }
│       └── core/sigla_key_vault.kt (gitignored)
├── plugin/withSiglaKeyVault.js    # config plugin 骨架（D4 的 allowBackup=false + dataExtractionRules），未注册
└── src/
    ├── SiglaKeyVaultModule.ts     # requireNativeModule<...>("SiglaKeyVault")，具名导出
    └── KeyVaultSpikeScreen.tsx    # spike 验证屏（route: app/key-vault-spike.tsx，随 spike 分支删）
```

UniFFI 生成的 Swift 文件直接作为 pod 的 `source_files` 与壳 Swift 同编进一个 module（免 `import`）；它顶部 `#if canImport(SiglaKeyVaultFFI) import SiglaKeyVaultFFI` 对应 xcframework `Headers/module.modulemap` 里的 `module SiglaKeyVaultFFI`。Kotlin 侧生成文件 `Native.register(..., "sigla_key_vault")` 走 JNA 从 `jniLibs/<abi>/libsigla_key_vault.so` 加载。

**Expo Module 与 UniFFI 共存方式**：零冲突。UniFFI 产物只是普通 Swift / Kotlin 源 + 一个 C 模块 / 一个 `.so`，Expo Module 的 `definition()` 直接调用；不需要 bridging header，不需要改 Podfile / settings.gradle。

## 4. 坑与规避

1. **xcframework 的 modulemap 必须叫 `module.modulemap`**：bindgen 产出 `SiglaKeyVaultFFI.modulemap`，直接喂 `-create-xcframework -headers` 不会被 Swift 认成 module。脚本里 `mv *.modulemap headers/module.modulemap`。
2. **staticlib 体积吓人但无意义**：单片 `libsigla_key_vault.a` **75 MB**（`strip` / `lto` 对 staticlib 不生效，依赖的 object 全在），链接后 dead-strip；Android `.so` 才是真实量级：**arm64 697 KB / x86_64 788 KB**（`opt-level="z"` + lto + strip），JNA 另 +166 KB/ABI。
3. **两条 cargo 同时跑会串行**（同一 `target/` 的 build directory lock），墙钟上 iOS / Android 并行没省时间。EAS 单平台单 job，无此问题。
4. 🔴 **ABI 覆盖要对齐**：spike 只编了 arm64-v8a + x86_64，而 RN 默认 `reactNativeArchitectures` 含 armeabi-v7a / x86 ⇒ APK 里那两个 ABI 有 `libjnidispatch.so` 没 `libsigla_key_vault.so`，装到 32 位设备会在 `Native.register` 时崩。实现票二选一：`build-android.sh` 补 `armeabi-v7a` + `x86`（各 +1 min 编译），或 `gradle.properties` 收窄 `reactNativeArchitectures`。
5. **本仓 worktree 路径 `.claude/worktrees/…` 不匹配 `ios-sim.sh` 的 `*/.worktrees/*`**，metro 端口回落 8081 撞主仓，dev-slot 拒绝复用；且 `dev-slot ios start --clear` 会把 `-- --clear` 透传给 `ios-sim.sh` 被拒。规避：`METRO_PORT=8123 node scripts/dev-slot.mjs ios start …`，要清缓存直接 `METRO_PORT=8123 pnpm ios --clear`。（既有坑，与 spike 无关，顺带记）
6. **worktree 没有 `.env.local`** ⇒ 红屏 `EXPO_PUBLIC_HL_NETWORK must be "mainnet" or "testnet", got undefined`，整个 bundle 起不来。从主仓拷一份即可。
7. **gradle 需要 `ANDROID_HOME`**：本机未设，第一次 `assembleDebug` 直接 `SDK location not found`。
8. **create-expo-module 模板的 default export 撞 `import-x/no-default-export`**：改具名 `export const SiglaKeyVault = requireNativeModule(...)`。
9. **JSON 里的 `uint64` 得是 JSON number**：JS 侧 viem typed data 用 `bigint`，`JSON.stringify` 要 replacer 转 `Number`（nonce < 2^53 安全）。alloy `TypedData` 的 serde 对 `uint64` 收 number 或十进制字符串都行——实现票若怕精度就传字符串。
10. **k256 低 S 规范化**：`sign_prehash_recoverable` 默认产低 S + 对应 recid，与 viem 一致（实测签名逐字节相同），不用手动 normalize。
11. 🔴 **`apps/mobile/.gitignore` 的 `ios/` / `android/` 未锚定，会把本模块的 `ios/` `android/` 源码目录一起吞掉**（第一次 `git status` 里 podspec / Swift / Kotlin 全部不见）。模块自己的 `.gitignore` 用 `!/ios/` `!/android/` 重新纳入，再单独列出要排除的二进制 / 生成物子目录。
12. **tvOS**：模板 podspec 带 `:tvos => '16.4'`，xcframework 没 tvOS 片会让 tvOS 配置报错；本仓无 tvOS，已删。

## 5. iOS 模拟器端到端（实测）

设备 iPhone 17 (`D6A7A1D8-9E0A-4FC8-8308-DA461BD3A9A1`) iOS 26.5 · metro :8123 · 本检出 HEAD 见 commit。

路径：`app/key-vault-spike.tsx` → `KeyVaultSpikeScreen` 挂载即跑：anvil #0 私钥（`0xac09…ff80`）→ `SiglaKeyVault.addressOf` / `SiglaKeyVault.signTypedData(pk, json)`（Uint8Array 进、Uint8Array 出）→ viem `verifyTypedData` + `account.signTypedData` 对拍。typed data = HL 风格 `HyperliquidSignTransaction` / chainId 421614 / `HyperliquidTransaction:ApproveAgent`（`rust/fixtures/approve-agent.json` 同一份）。

结果 ✅（`xcrun simctl openurl … sigla://key-vault-spike` + `simctl io screenshot` 取证；agent-device 当时被主仓一条孤儿 claim 占着，没用它）：

```
verified: true · sameAsViem: true
native address: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
sig: 0xca13e5a3c39cd1153f4f3e1b33bc06ae58d6b28be816fde36063ecd009617ed07b8f909f10d6ee93ab47f9a711966eaa2ccf7778a6479a362f49fbb70a0a5e981b
native round-trip: 34 ms
```

`34 ms` = `addressOf` + `signTypedData` 两次 JS→Swift→Rust 往返（debug 包、模拟器、含首次调用）；签名与 Rust 单测 / Node viem 完全相同。

## 6. Android

- `cargo ndk -t arm64-v8a -t x86_64 -P 24` 出 `.so`，`expo prebuild --platform android` + `./gradlew :app:assembleDebug` 绿（18.5 min 全工程冷编，Kotlin 2.1.20 编 UniFFI 生成物零改动）。
- `app-debug.apk` 内：`lib/arm64-v8a/libsigla_key_vault.so`（697 KB）、`lib/x86_64/libsigla_key_vault.so`（788 KB）、四个 ABI 的 `libjnidispatch.so`（JNA aar 带来）。
- 模拟器运行 ✅（AVD `Medium_Phone_API_36`，arm64-v8a，headless `-no-window`）：`adb install` → `adb reverse tcp:8123` → `sigla://expo-development-client/?url=http://localhost:8123` 连 metro → `sigla://key-vault-spike`。`uiautomator dump` 读屏：

  ```
  verified: true · sameAsViem: true
  native address: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
  sig: 0xca13e5a3c39cd1153f4f3e1b33bc06ae58d6b28be816fde36063ecd009617ed07b8f909f10d6ee93ab47f9a711966eaa2ccf7778a6479a362f49fbb70a0a5e981b
  native round-trip: 3351 ms
  ```

  签名与 Rust 单测 / Node viem / iOS 三方**完全相同**。`3351 ms` 是 debug 包 + 模拟器 + **首次调用含 JNA `Native.register` 加载 `.so` 与 Kotlin 绑定初始化**，不代表稳态；稳态数字归实现票（release 包真机）。
- 坑：`pro.sigla.mobile://expo-development-client/…` 这个 scheme 在 Android 上**解析不到 Activity**（iOS 的 `ios-sim.sh` 用的是 `sigla://…?url=`），Android 要用 app scheme `sigla://expo-development-client/?url=…`。

## 7. EAS Build 评估（纸面，未云端跑）

依据：[`build-reference/infrastructure`](https://docs.expo.dev/build-reference/infrastructure/)（镜像内容）、[`build-reference/ios-builds`](https://docs.expo.dev/build-reference/ios-builds/) / [`android-builds`](https://docs.expo.dev/build-reference/android-builds/)（步骤顺序）、[`build-reference/npm-hooks`](https://docs.expo.dev/build-reference/npm-hooks/)、[`custom-builds/schema`](https://docs.expo.dev/custom-builds/schema/)、[`eas/json`](https://docs.expo.dev/eas/json/)。

**事实**：
- iOS / Android 镜像**都不预装 Rust**（infrastructure 页全文无 rust / cargo / rustup）。Android 镜像预装 NDK（最新 `ubuntu-26.04-jdk-17-ndk-r27b-sdk-58` = NDK 27.1.12297006）。iOS 镜像预装 Node / pnpm / CocoaPods / fastlane，macOS Tahoe 26.6 + Xcode 27.1 RC；有无 Homebrew 文档未写（rustup-init 不依赖 brew）。
- 步骤顺序（iOS）：… ④ `eas-build-pre-install` → ⑤ install → ⑧ `expo prebuild` → ⑩ `pod install` → ⑪ `eas-build-post-install` → ⑭ fastlane gym。**xcframework 必须在 ⑩ 之前存在**（podspec `vendored_frameworks` 在 pod install 时解析），所以 Rust 编译只能挂 **pre-install**（或 podspec `prepare_command`）。Android 的 gradle 在 post-install 之后，pre / post 都可。
- `env` 只适合入仓的非密值；跨 step 传 env 要 `set-env`（custom build，`export` 不跨 step）。`cache.paths`「successful build 后保存、下次开头恢复」，无文档化大小上限；文档明说对 node_modules 不划算（非本机缓存，要上传下载）。
- 钩子定义在 **app 目录的 `package.json`**（monorepo 里即 `apps/mobile/package.json`，与 eas.json 同级）。

**方案 A（推荐先试）：npm hook，零 custom build**

```jsonc
// apps/mobile/package.json
"scripts": {
  "eas-build-pre-install": "bash modules/sigla-key-vault/rust/scripts/eas-build-pre-install.sh"
}
// apps/mobile/eas.json 各 profile
"cache": { "key": "rust-v1", "paths": ["~/.cargo/bin", "~/.cargo/registry", "~/.rustup"] }
```

脚本已写在 `rust/scripts/eas-build-pre-install.sh`：rustup-init `-y --profile minimal --default-toolchain <Cargo.toml rust-version>` 装到 `$HOME`（免 sudo）→ 按 `EAS_BUILD_PLATFORM` 分支 → iOS 跑 `build-ios.sh`（两片 target 自动 `rustup target add`）/ Android `cargo install cargo-ndk` + `build-android.sh`。用 `$HOME/.cargo/bin` 进 PATH 的方式在脚本内自洽，不依赖跨 step 传递。

**方案 B：custom build `.eas/build/*.yml`**（A 的 hook 时机不够、或要把 Rust 作为独立 step 看日志 / 用 `set-env` 时）：`eas/checkout → eas/install_node_modules → run: rustup… → eas/prebuild → run: pod install → eas/configure_ios_credentials → eas/generate_gymfile_from_template → eas/run_fastlane → eas/find_and_upload_build_artifacts`。步骤名已从 schema 页核对。

**不确定点（必须云端实跑一次才能关）**：
1. 冷构建时长：rustup-init（~30 s）+ 冷编两 target（本机 M 系 2.5 min，EAS Mac mini 估 3–5 min）+ cargo-ndk 源码编（~1–2 min，Android）。`cache.paths` 能否把 `~/.cargo` / `~/.rustup` 缓回来、缓存 tarball 体积（`~/.rustup` 带 target ≈ 1 GB；`rust/target/` 冷编后 ≈ 1 GB，**不建议缓 target**，可考虑 `sccache`）。
2. iOS 镜像上 `rustup-init` 的网络出口与 `~/.cargo` 写权限（理论无问题，EAS 的 npm hook 常规就是 `curl | sh` 装东西，但没实证）。
3. Android 镜像的 NDK 变量名（cargo-ndk 认 `ANDROID_NDK_HOME` / `ANDROID_NDK_ROOT` / `ANDROID_HOME/ndk/<ver>`，`build-android.sh` 已做 `ANDROID_HOME/ndk/*` 回退，覆盖面够）。
4. `eas build --local`（本仓 `ship-testflight` / `build-apk` skill 走的路）在本机复用已装的 rustup，天然通过；但它也会跑 pre-install hook ⇒ 每次本地 release 包多一次 Rust 增量编译（有 target 缓存时秒级）。
5. `requireCommit: true` + 产物 gitignored：EAS 上传的是 git 工作树快照，gitignored 的 xcframework **不会**上传——这正是「源码构建」想要的，但意味着 hook 一次失败整次构建失败，没有「用上次的二进制」兜底。

## 8. 新依赖准入评估（ADR-0126 六判据）

本 spike 引入的全部是**构建期 / 原生侧**依赖，不在 npm 矩阵里，按 ADR-0126 判据⑥ 落 **③态**（矩阵无收录 ⇒ ①②④ 独立举证 + 登记 `dependency-admissions.jsonc`——登记归实现票）。JS 侧**零新增 npm 依赖**（`expo` 的 `requireNativeModule` 与 `viem` 都是存量）。

| 依赖 | 层 | ① New Arch | ② config plugin / 纯 JS | ③ 双端 | ④ 近 12 个月维护 | ⑤ 可退出 | ⑥ |
|---|---|---|---|---|---|---|---|
| **Expo Modules API**（`expo-modules-core`，本地模块） | 原生 | ✅ 官方 New Arch 原生 | ✅ 本地模块走 autolinking，不需 plugin；D4 的 manifest 改动用自带 plugin 骨架 | ✅ | ✅ SDK 57 当期 | 退出 = 换 Nitro / TurboModule，壳代码 ~100 行 | ①态（SDK 自带） |
| **uniffi 0.32.2**（Rust crate + bindgen） | Rust / 构建 | n/a（不进 JS） | n/a | ✅ Swift + Kotlin 同源 | ✅ 2026 年持续发版（0.28→0.32） | 退出 = 手写 C ABI + 两份绑定，成本高但可估（接口面 ≤10 函数） | ③态 |
| **k256 0.13 / alloy 1.7 / zeroize 1** | Rust | n/a | n/a | ✅ | ✅ RustCrypto / alloy-rs 活跃主线 | 退出 = 换 `secp256k1`（libsecp C 绑定）/ 手写 EIP-712，接口同形 | ③态 |
| **cargo-ndk 4.1.2** | 构建 | n/a | n/a | Android only（构建工具，非运行时） | ✅ | 退出 = 手写 `cargo build --target` + `CC_aarch64_linux_android` 等 env，~20 行脚本 | ③态 |
| **JNA 5.17.0 (aar)** | Android 运行时 | n/a（纯 JVM / JNI） | n/a | Android only（UniFFI Kotlin 的硬依赖） | ✅ 2025–2026 持续发版 | 退出 = 跟 uniffi 一起退 | ③态；APK 每 ABI +~120–170 KB |
| **Rust toolchain（rustup）** | 构建 | n/a | n/a | ✅ | ✅ | 退出 = D2 改双实现 | 开发者本机与 EAS 各装一次 |

🔴 两条要在实现票里钉死的事：**(a)** `Cargo.lock` 入库（可复现，spike 已提交）；**(b)** uniffi 版本与 Expo SDK 升级解耦——`bindings_contract_version` 变更只影响生成物，生成物不入库，SDK 升级不会被它卡住（判据⑥ 的核心关切）。

## 9. 对决议 D2 的建议

**继续 D2（单一 Rust 核心 + UniFFI + Expo Module），不改双实现。** 理由：

1. 构建链**没有一处需要 hack**：UniFFI 产物就是普通 Swift / Kotlin 源，Expo Module 直接调；SDK 57 autolinking 对本地模块零配置；Swift 6.3 / Kotlin 2.1 / iOS 16.4 / minSdk 24 全部直接过。
2. **正确性一次到位**：Rust 签名与 viem 逐字节相同，EIP-712 编码由 alloy 承担，不用自己写 `hashStruct`。双实现路线要在 Swift（`P256K` 没有 EIP-712）与 Kotlin（`secp256k1-kmp` 同样没有）各手写一份 EIP-712 编码器——那才是 SIGLA-1462 反对的「必然漂移」。
3. 代价集中在**构建时间与 EAS 装工具链**，都是工程问题不是可行性问题；本地 dev loop 不受影响（Rust 预编成 `.a` / `.so` 后 `pnpm ios` 秒起，改 Rust 才重跑 `build-ios.sh`，增量约 10 s）。

**附带条件（进实现票 AC）**：
- EAS 云端跑一次 development profile（iOS + Android），关 §7 五个不确定点，数字回填本文。
- `build-*.sh` 挂进 `pnpm ios:build` / prebuild 流程（podspec `prepare_command` + gradle `exec` task，或 `eas-build-pre-install`），让「忘了编 Rust」不可能发生——当前 spike 是手动跑脚本。
- Android ABI 对齐（§4 ④）。
- 删 `app/key-vault-spike.tsx` 与 `KeyVaultSpikeScreen.tsx`，换成真正的 `KeyVault` port adapter（D7）。

**若改双实现**才有意义的触发条件（都没出现）：EAS 镜像禁止 rustup（没有）、UniFFI 与 expo-modules-core 符号冲突（没有）、Swift 6 strict concurrency 拒编生成物（未开 strict，当前无警告）。

## 10. 实现票落地实测（SIGLA-1479，2026-10-17）

> 原生壳 + 构建链在 develop 落地（`517bf6ddc` 起）。本节关掉 §7 的五个不确定点，并补实现期新撞到的坑。设计取舍见 [ADR-0177 落地补记（SIGLA-1479）](../../adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)。

### 10.1 EAS 云端构建（development 档）

| 构建 | 结果 | 机器 | 关键阶段耗时 |
|---|---|---|---|
| Android `development`（[f58272d4](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/f58272d4-c93f-4ba1-9403-30cfaa492830)） | ✅ FINISHED，总 27.4 min | AMD 4 vCPU / 15.6 GB，镜像 `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57` | pre-install **44 s**（rustup ~17 s + `cargo install cargo-ndk` 26 s）· gradle 24.2 min，其中 `buildRustCore` 05:11:33→05:23:18 ≈ **11.8 min**（四 ABI 冷编 3m38 / 2m11 / 1m15 / 56s + 宿主 18s，与其他 gradle 任务抢 4 核） |
| iOS `development-simulator`（[70ec66ab](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/70ec66ab-5ec4-44fa-9c39-1a2c1d8d005b)） | ✅ FINISHED，总 13.4 min | Apple M4 Pro 5 vCPU / 20 GB，Xcode 26.6 | pre-install **12 s**（rustup 11 s）· pod install 181 s，其中 Rust 三 target + bindgen ≈ **2.4 min** · fastlane 7.8 min |
| iOS `development`（真机 AdHoc，[fc645db5](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/fc645db5-a1e0-4424-a88d-35ff4b18564d)） | ❌ 与本票无关：Rust 段全绿（pre-install 11 s、pod install 内 Rust ~1m55s），xcodebuild 签名阶段报 AdHoc 描述文件「doesn't include the Push Notifications capability / aps-environment」 | 同上 | 凭据债：描述文件 2026-06-30 生成，之后才接 `expo-notifications`。非交互构建不会重生成描述文件（带 ASC API Key 也不会）；需大佬交互跑一次 `cd apps/mobile && eas credentials -p ios`（或交互 `eas build -p ios --profile development`）让 EAS 同步能力重签 |

**最终提交 `bcc40a526`（撤 cache 后）复跑双端均绿**：iOS `development-simulator` [f219edb5](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/f219edb5-c052-43b5-a0ab-b3c40c79a615) 13.1 min（pre-install 11 s、pod install 内 Rust 2m32s、fastlane 7.8 min）；Android `development` [11588c82](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/11588c82-b510-429e-b09a-0cdae6c58b9e) 19.2 min（pre-install 44 s、gradle 16.9 min，其中 `buildRustCore` ≈ 12.4 min）。EAS 云端 Android APK（f58272d4）装进模拟机跑自检 8/8，四 ABI 均含 `libsigla_key_vault.so` + `libjnidispatch.so`。

为了不被凭据债挡住，`eas.json` 加了 `development-simulator`（继承 `development`、`ios.simulator: true`、不签名），供 agent / CI 在云端验原生构建链。

### 10.2 §7 五个不确定点结论

1. **冷构建时长与 cache**：时长见上表。**cache 不可用，已撤**：EAS 的 `RESTORE_CACHE` 在 `eas-build-pre-install` **之后**执行（iOS 顺序实测：PRE_INSTALL_HOOK 05:35:36 → RESTORE_CACHE 05:37:17 → INSTALL_PODS），钩子跑时 cache 还没回来；恢复又把刚装好的 rustup 目录覆盖，rustup 清单与文件冲突 `failed to install component: 'rust-std-x86_64-apple-ios', detected conflict` ⇒ pod install 失败（[77d9e2ea](https://expo.dev/accounts/forsigner/projects/sigla-mobile/builds/77d9e2ea-1281-4bec-a8e7-aa4e84c5cbbf)，cache 命中但构建红）。现装只要 10–44 s，cache 下载 + 上传本身 ~27 s，收益为零。`rust/target/` 一直不缓存（冷编每平台 2.4–11.8 min 是当前代价）。
2. **iOS 镜像网络出口与写权限**：✅ `curl https://sh.rustup.rs | sh` 正常，装到 `$HOME/.cargo` 无需 sudo。
3. **Android NDK 变量**：✅ 镜像导出 `ANDROID_NDK_HOME=/home/expo/Android/Sdk/ndk/27.1.12297006`，cargo-ndk 直接用。
4. **`eas build --local`**：未实跑。逻辑上：钩子在本机走 `rustup toolchain install`（已装则秒过）、cargo-ndk 已装则跳过；编译仍由 pod install / gradle 按指纹触发，不会因 local build 多编。
5. **`requireCommit` + 产物 gitignored**：✅ 每次云构建都从源码冷编，无二进制兜底；钩子或编译失败 = 整次构建失败（本票撞到三次，见 10.3）。

### 10.3 实现期新坑

1. 🔴 **Linux 宿主上 release `strip = true` 剥掉 cdylib 的 UniFFI 元数据**：`uniffi-bindgen --library libsigla_key_vault.so` 报 `No UniFFI metadata found`。macOS `.dylib` 不受影响，本机测不出。改从宿主 staticlib（`.a`）生成 Kotlin 绑定（strip 不作用于 `.a`，iOS 侧本就读 `.a`）。
2. 🔴 **EAS simulator 构建同时编 arm64 + x86_64**（`ONLY_ACTIVE_ARCH=NO`）：xcframework 只有 arm64 模拟器片 ⇒ CocoaPods `[CP] SiglaKeyVaultCore.xcframework: Unable to find matching slice … (arm64 x86_64)`，头文件不拷，生成的 Swift 报一串 `cannot find type 'RustBuffer'`。补 `x86_64-apple-ios` 并与 `aarch64-apple-ios-sim` lipo 成 `ios-arm64_x86_64-simulator` 一片。本机 Debug 只编当前架构，测不出。
3. 🔴 **expo iOS：AsyncFunction 闭包 throw 时，JS 只收到 `FunctionCallException: Calling the 'x' function has failed (at …)`**，cause 链不进 JS，码表的 detail（策略拒签原因等）丢失；`error.code` 倒是根因的。改 Promise 形态 `promise.reject(VaultException)` 直接拒，并覆写 `debugDescription`（JS message 取 `String(reflecting:)`）。Android 的包装是 `Call to function 'X.y' has been rejected.\n→ Caused by: <原文>`，JS 门面解析 Caused by 行。
4. 🔴 **iOS 模拟器不强制 Keychain ACL**：`.userPresence` 条目读取零弹窗（无 SEP）。改为确认档读取前显式 `LAContext.evaluatePolicy(.deviceOwnerAuthentication)` 再把同一 context 交给 Keychain——真机由 SEP 强制，模拟器也能真实弹 Face ID（`notifyutil -p com.apple.BiometricKit_Sim.pearl.match` 通过，`pearl.nomatch` → 「Face Not Recognized」→ Cancel ⇒ `ERR_VAULT_USER_CANCELED`）。
5. **iOS 模拟器无法模拟「无锁屏」**：取消 Face ID 录入后 `canEvaluatePolicy(.deviceOwnerAuthentication)` 仍为真、`WhenPasscodeSet` 条目也不消失——模拟器视为恒有密码。iOS 的「无锁屏拒建」「关密码条目消失」两条只能真机验（归 SIGLA-1490 testnet QA）。
6. **Android 模拟机 Keystore 是软件实现**：真实包裹 key 的 `KeyInfo.securityLevel` = SOFTWARE ⇒ 上报 `softwareRefused`（Debug + 模拟机放行）。`strongBox` / `tee` 上报只能真机验。
7. **Android 关锁屏后密文成僵尸**：认证绑定 key 被系统作废，但 `noBackupFilesDir` 里的密文文件仍在、清单仍列出。按 iOS 语义改为「设备无锁屏或确认档 key 已作废 ⇒ 整库清空」，实测：留存 3 条 → `locksettings clear` → 清单 0 条。
8. Android 凭据面板是 `FLAG_SECURE`，`screencap` 全黑；证据改读 `uiautomator dump` 里的 `com.android.systemui` 节点。
9. 本机 `rustup` 按 `rust-toolchain.toml` 自动装了 `1.99.1` 独立工具链（与 `stable` 同版本，但目录不同 ⇒ 首次全量重编）。

### 10.4 设备实测（dev-only 自检页 `sigla://dev/key-vault`）

| 检查 | iOS 模拟器（iPhone 17 / iOS 26.5） | Android 模拟机（API 36 arm64，本机包 + EAS 云端 APK 各一次） |
|---|---|---|
| 静默档 `signTypedData`（`Agent`）→ viem `verifyTypedData` | ✅ | ✅ |
| 导入私钥 → 确认档 `signTypedData`（HL `ApproveAgent`）== viem 签名且验签真 | ✅（Face ID） | ✅（PIN） |
| 确认档 `signEvmTransaction`（Bridge2 入金）== viem 序列化、`recoverTransactionAddress` == 签名者 | ✅ | ✅ |
| 未知 domain → `ERR_VAULT_POLICY_REJECTED` + detail `UnknownDomain`（预览先拒，不弹认证） | ✅ | ✅ |
| 导入助记词 → vaultId == index-0；`deriveAccount(1)`（读 seed 弹认证）== viem index-1 | ✅ | ✅ |
| 新建 12 词钱包 → 清单含 seed + master | ✅ | ✅ |
| 一轮自检认证次数（3 次签名 / 派生 + 5 次删根密钥） | 8 次 Face ID | 8 次 PIN |
| 无锁屏 → 创建 / 两种导入 / 静默 key 全部 `ERR_VAULT_DEVICE_NOT_SECURE` | ⚠️ 模拟器无法模拟（10.3-5） | ✅ 4/4 |
| 关锁屏后条目消失 | ⚠️ 同上 | ✅ 3 → 0 |
| 取消认证 → `ERR_VAULT_USER_CANCELED` | ✅ | ✅（返回键） |
| 安全级别上报 | `softwareRefused`（模拟器无 SEP，如实） | `softwareRefused`（模拟机软件 Keystore，如实） |
