# 依赖清单

密钥金库的全部第三方依赖，以及它们按 [ADR-0126](../../adr/0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 六判据的准入结论。

- **机器可读的权威表**：`apps/mobile/dependency-admissions.jsonc`，每条附逐判据举证（`evidence`）、官方源、复核触发条件。
- **一致性闸**：`scripts/native-dependency-admissions.mjs`，挂在 `pnpm arch:audit` 上，CI gates job 跑（ADR-0308）。
- 本页是人读的汇总。采集日期 2026-10-18；维护活跃度按 ADR-0126 判「本仓实装的那条版本线」，不按包名判。

## 1. Rust crate（`RS/Cargo.toml`，`Cargo.lock` 入库，构建一律 `--locked`）

| crate | 锁定版本 | 用途 | 判据④ 维护 | 备注 |
|---|---|---|---|---|
| uniffi | 0.32.2 | Rust → Swift / Kotlin 绑定（proc-macro + library mode） | 🟢 2026-09-23 | 带 `cli` feature 是为了编出 `uniffi-bindgen` bin，会让依赖图里多出 clap 等包（不进产物） |
| k256 | 0.13.4 | secp256k1 签名 + recovery id | 🟡 本线 2024-09-20 后没有发版 | 被 alloy 钉住：alloy-consensus 2.5.0（2026-09-23）与 alloy-primitives 1.7.3 仍声明 `k256 ^0.13`，两仓 main 分支同（2026-10-18 复核），单独换线会出双份 |
| alloy-primitives / dyn-abi / sol-types | 1.7.3 | EIP-712 编码哈希、ABI | 🟢 2026-09-10 | RUSTSEC-2025-0073（TypedData 哈希 panic）在 ≥1.4.1 修复，已不受影响 |
| **alloy-consensus / alloy-eips** | **2.5.0** | EIP-1559 交易编码 | 🟢 2026-09-23，是最新版 | SIGLA-1498 从 1.8.3 升上来：零 API 迁移，2.5.0 仍用 alloy-primitives ^1.6 / k256 ^0.13，与 core 1.7.3 共用一份，没有多出重复 crate。传递依赖新增 alloy-eip8141 0.1.1（alloy-eips 的必选依赖），alloy-eip7928 升到 0.4.11。MSRV 1.94.1 |
| **bip39** | **3.0.0** | 助记词 ↔ 熵（`zeroize` feature） | 🟢 2026-09-17，是最新版 | SIGLA-1498 从 2.2.2 升上来：3.0 的变化（生成 API、OS RNG、多语种前缀查找）不在本仓调用面，依赖声明与 2.2.2 相同。MSRV 1.90 |
| hmac / sha2 | 0.12.1 / 0.10.9 | 自写 BIP-32 用的 HMAC-SHA512 | 🟡 被 k256 0.13（rfc6979）与 alloy-eips 钉住 | 与 k256 共用同一份 |
| **argon2** | **0.6.0** | 云备份 KDF，Argon2id | 🟢 2026-08-27 | 本票从 0.5 升上来：0.5 线自 2024-01 起没有发版，判据④ 不过。改为 `default-features = false, features = ["alloc", "zeroize"]`，不带 password-hash 那一套 |
| **chacha20poly1305** | **0.11.0** | 云备份 AEAD，XChaCha20-Poly1305 | 🟢 2026-06-28 | 本票从 0.10 升上来：0.10 线自 2022-08 起没有发版。0.11 把清零改成可选 feature，因此显式开启 `zeroize`；不开会被 `zeroize_audit` 编译期拦下 |
| rand_core | 0.6.4（getrandom 0.2.17） | OsRng | 🟡 rand_core 0.6 被 k256 0.13 钉住；平台后端 getrandom 0.2 仍在维护（2026-01） | — |
| unicode-normalization | 0.1.26 | 助记词 / 密码 NFC 规范化 | 🟢 2026-10-16 | — |
| **base64** | **0.23.1** | 信封字段编码 | 🟢 2026-08-04 | 本票从 0.22 升上来：0.22 线自 2024-04 起没有发版 |
| zeroize | 1.9.1 | 清零（derive） | 🟢 2026-10-06 | — |
| serde / serde_json | 1.0.229 / 1.0.154 | 信封头、typed data JSON | 🟢 | — |
| thiserror | 2.0.21 | 错误 derive（只有编译期宏） | 🟢 | — |
| zxcvbn | 3.1.1 | 备份密码强度评分 | 🟢 2026-04-24 | 传递依赖 fancy-regex、regex、itertools、time、lazy_static 都在维护 |
| **hpke** | **0.14.1** | 非对称云备份条目封装（RFC 9180，DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20-Poly1305） | 🟢 2026-09-06，是最新版 | SIGLA-1542 引入（ADR-0183）。`default-features = false`，只开 `alloc` / `getrandom` / `x25519` / `chacha`，不带 ML-KEM / NIST 曲线 / AES。与已有 chacha20poly1305 0.11 共用；新增传递依赖 x25519-dalek 3.0.0、hkdf 0.13.0、hmac 0.13.0、sha2 0.11.1 |
| **ed25519-dalek** | **3.0.0** | 非对称云备份条目签名（`verify_strict` 验签） | 🟢 2026-07-06，是最新版 | SIGLA-1542 引入（ADR-0183）。只开 `zeroize`；选 3.x 是为与 hpke 0.14 共用 curve25519-dalek 5.0.0 / sha2 0.11 / rand_core 0.10 一代，2.2 会再拉一套旧代。新增传递依赖 curve25519-dalek 5.0.0（+ derive 0.1.1、fiat-crypto 0.3.0）、ed25519 3.0.0、signature 3.0.0 |

升级后多出一套 RustCrypto 新一代 trait（`digest 0.11`、`crypto-common 0.2`、`block-buffer 0.12`）。原因是 argon2 0.6 与 chacha20poly1305 0.11 已经换代，而 k256 0.13 一侧仍在旧代。代价是体积，不是正确性：两代 crate 各自独立，没有跨代传递秘密的地方。等 alloy 跟进 k256 0.14 后会收敛成一套；SIGLA-1498 复核时上游还没跟进，复核条件是「alloy-consensus 与 alloy-primitives 的最新版都声明 `k256 ^0.14+`」。

## 2. Android gradle（`KV/android/build.gradle`）

| 坐标 | 版本 | 用途 | 判据④ | 备注 |
|---|---|---|---|---|
| `net.java.dev.jna:jna` | **5.19.1@aar** | UniFFI Kotlin 绑定的运行时 | 🟢 2026-06-12，是最新版 | SIGLA-1498 从 5.17.0 升上来，带上 5.18.x 的 `Structure` 死锁与 `sortFields` 竞态修复 |
| `com.google.android.gms:play-services-auth` | 22.0.0 | Drive `appDataFolder` 授权（`AuthorizationClient`） | 🟢 2026-08-25，是最新版 | 只用于 Android 云备份 |

隐式依赖：`kotlinx-coroutines` 来自 `expo-modules-core` 的 `api` 依赖（1.10.2，在 Expo 矩阵内），升 Expo SDK 时版本会跟着变。生物识别用框架 API `android.hardware.biometrics.BiometricPrompt`，没有引 `androidx.biometric`。

iOS 侧除 `ExpoModulesCore` 外没有第三方依赖（`IOS/SiglaKeyVault.podspec:30`）。

## 3. 构建工具（不进运行时产物）

| 工具 | 版本 | 钉在哪 | 备注 |
|---|---|---|---|
| Rust toolchain | 1.99.1（MSRV 1.94.1，随 alloy 2.x） | `RS/rust-toolchain.toml` | EAS 上由 `eas-build-pre-install.sh` 先装 rustup（见下行），再 `rustup toolchain install` |
| rustup | 1.29.1 | `RS/scripts/eas-build-pre-install.sh` | EAS 上下固定版本 `rustup-init` 并比对脚本内写死的 sha256（`aarch64-apple-darwin` / `x86_64-unknown-linux-gnu`），未知机器失败；装完关 auto-self-update（SIGLA-1495，L-14 ① 已关闭） |
| cargo-ndk | 4.1.2 | `RS/scripts/build-android.sh`、`eas-build-pre-install.sh`：PATH 上的版本不是 4.1.2 就 `cargo install --locked --force` 装回（本票补的版本检查，此前只判断「有没有」） | 🟡 2025-08 后没有发版，但仓库仍有提交（「有提交没发版」，不是停维护） |
| Android NDK | 27.1.12297006（r27b，= RN 0.86 的 `ndkVersion`） | 模块 `android/build.gradle`（`ndkVersion` 字面量 + 配置期断言等于 `rootProject.ext.ndkVersion`）、`RS/scripts/build-android.sh`（校验 `Pkg.Revision`） | EAS sdk-57 镜像预装同版本；两处由 admissions `android-ndk` 条目守一致（SIGLA-1495，L-14 ③ 已关闭） |

## 4. CI 闸

| 闸 | 跑在哪 | 守什么 |
|---|---|---|
| `scripts/native-dependency-admissions.mjs` | `pnpm arch:audit`（CI gates） | `apps/mobile/modules/*` 的 Cargo.lock 根包依赖 / build.gradle / podspec 与登记表双向一致；锁定版本与登记的版本线一致；同一依赖不得登记两次；进了构建清单的条目必须 `admitted` 且判据举证齐全 |
| `… --self-test` | CI `ci.yml` 的 `fixtures` job（`scripts/ci-fixtures.mjs`） | 上一条闸确实咬得动（21 个红绿用例） |
| `.github/workflows/key-vault-rust.yml` | CI：`RS/**` 有变更时由 `ci.yml` 调用（结果进 `ci-ok`）跑前四项与 `cargo deny check bans sources`；`cargo deny check advisories` 只在每周一定时 / 手动跑（新公告与代码改动无关，不进 `ci-ok`） | `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test --release`、`cargo deny check bans sources`；定时另跑 `cargo deny check advisories` |

`RS/deny.toml` 只忽略一条 unmaintained 类 informational 公告，并附理由：**RUSTSEC-2024-0436（paste 1.0.15）**。它是 alloy-primitives 带进来的 proc-macro，只在编译期运行。cargo-deny 按构建图扫描，所以只出现在 lock 里的 derivative 2.2.0（RUSTSEC-2024-0388，ruint 的可选 feature）不会报出来，不需要忽略。2026-10-18 本机 `cargo deny 0.20.2` 结果：`advisories ok, sources ok`。

## 5. 安全公告扫描（2026-10-18）

以 RustSec advisory-db（HEAD 2026-10-17）对 `Cargo.lock` 全部包做比对：**没有命中任何漏洞类公告**。在库里有条目的包都落在已修复区间，或不受影响，例如 alloy-dyn-abi RUSTSEC-2025-0073、ruint RUSTSEC-2026-0220、rand RUSTSEC-2026-0097、time RUSTSEC-2026-0009。只剩上一节那两条 informational。
