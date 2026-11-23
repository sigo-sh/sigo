# mobile 内置钱包审计包

供第三方安全审计使用：Sigla mobile 内置自托管钱包（[ADR-0177](../../adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)，spec SIGLA-1476 User Story 61）。按 ADR-0177，上线 mainnet 前必须通过第三方安全审计，本包圈定审计范围。

## 内容（对应 User Story 61）

| US 61 要求 | 文档 |
|---|---|
| 威胁模型 | [threat-model.md](./threat-model.md)：资产、攻击者、信任边界、威胁 × 控制矩阵 |
| 密钥生命周期图 | [key-lifecycle.md](./key-lifecycle.md)：生成 → 存储 → 使用 → 备份 / 恢复 → 销毁，逐类密钥与 ACL |
| 依赖清单 | [dependencies.md](./dependencies.md)：crate / gradle / 构建工具、ADR-0126 准入结论、安全公告扫描、CI 闸 |
| 测试向量 | [test-vectors-and-policy-regression.md](./test-vectors-and-policy-regression.md) §2 |
| 策略白名单回归用例 | [test-vectors-and-policy-regression.md](./test-vectors-and-policy-regression.md) §3.3 |
| 截屏保护证据 | [screenshot-protection.md](./screenshot-protection.md) |
| JS↔native 边界说明 | [js-native-boundary.md](./js-native-boundary.md)：只传 typed data / 交易 / CCTP 意图 / 地址 / 签名 |
| 已知限制 | [known-limitations.md](./known-limitations.md)：含 EAS 冷构建、Passkey PRF v2、HL 3 名额假设 |
| 端到端 QA 证据 | [qa-evidence.md](./qa-evidence.md)：testnet 三条全程 × iOS / Android |

## 审计范围

**在范围内（可信计算基）：**

| 路径 | 内容 |
|---|---|
| `apps/mobile/modules/sigla-key-vault/rust/`（下文 `RS/`） | Rust 核心：助记词、BIP-32、secp256k1、EIP-712、EIP-1559、签名策略三档（含字段级约束）、原子批签（`batch.rs`）、CCTP 入金意图（`policy/cctp.rs`）、Argon2id 信封、zeroize |
| `apps/mobile/modules/sigla-key-vault/ios/`（`IOS/`） | Swift 壳：Keychain ACL、LAContext、InstallGuard、iCloud、原生 view、原生签名确认面（`SigningConfirmationWindow.swift` / `SigningConfirmationContent.swift`）、生成的确认面文案（`NativeSigningStrings.swift`） |
| `apps/mobile/modules/sigla-key-vault/android/src/main/java/pro/sigla/keyvault/`（`AND/`） | Kotlin 壳：Keystore、BiometricPrompt、Drive、原生 view、原生签名确认面（`SigningConfirmationActivity.kt` / `SigningConfirmationContent.kt`）、生成的确认面文案（`NativeSigningStrings.kt`） |
| `apps/mobile/modules/sigla-key-vault/src/` 与 `app.plugin.js`（`KV/`） | JS 门面、config plugin（entitlements、`allowBackup=false`） |
| `apps/mobile/modules/sigla-key-vault/i18n/native-signing/` 与 `scripts/gen-native-strings.mjs` | 原生确认面文案的单一源头与 codegen（ADR-0178 决策 7）；`scripts/confirmation-surface.test.mjs` 守确认面入参与内容来源 |

**在范围内（JS 侧的门，按「已被攻破」假设审）：**

- `contexts/wallet/`：本地钱包聚合、备份状态机、命令。
- `contexts/account/src/application/master-signing/masterActionGate.ts` 与 `domain/master-signing/`：Privy / 外部钱包腿的 master 确认门与批次（本地钱包签名器带 `nativeConfirmation`，对门直通）。
- `contexts/account/src/infrastructure/key-vault/vaultMasterWallet.ts` 与 `application/master-signing/presignedUserAction.ts`：本地钱包 master 只经 `confirmAndSign`；确认前预构建整批 payload（HL typed data 由 SDK 干跑截取、回放时按 digest 交出预签名）。
- `contexts/account/src/infrastructure/key-vault/`：静默档作为 agent 托管（`vaultSessionWallet.ts`）、金库 master 发交易与 CCTP 意图（`vaultMasterWallet.ts`）。

**不在范围内：** Hyperliquid L1、Circle CCTP 合约、Privy TEE、外部钱包 App、web 壳、`apps/server`（它不接触任何密钥材料）。

## 快照

本包以 SIGLA-1490 的提交为准（`git log --grep SIGLA-1490`），文中行号都对应这个提交。SIGLA-1492（ADR-0178，子票 SIGLA-1499 ~ SIGLA-1505）改动过的段落以 SIGLA-1505 的提交为准。代码一旦改动，行号就会漂移，以函数名为准。

## 复现

```bash
# Rust 核心：全部测试 + lint + 安全公告
cd apps/mobile/modules/sigla-key-vault/rust
cargo test --locked --release && cargo clippy --locked --all-targets -- -D warnings && cargo fmt --check
cargo deny --locked check advisories sources

# 依赖登记一致性 + 闸自检
node scripts/native-dependency-admissions.mjs && node scripts/native-dependency-admissions.mjs --self-test

# TS 侧契约（mobile 含确认面入参守卫 confirmation-surface.test.mjs 与文案 codegen 测试）
pnpm --filter @sigla/wallet test && pnpm --filter @sigla/account test && pnpm --filter mobile test

# 原生确认面文案：入库生成物 = 源头 codegen 产物
pnpm --filter mobile native-strings:check

# 设备构建（源码构建，仓库里没有二进制）
pnpm --filter mobile ios:build          # iOS：podspec 求值时编 Rust → xcframework
cd apps/mobile && npx expo run:android  # Android：gradle buildRustCore → jniLibs
```

## 相关文档

- [ADR-0177](../../adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)：技术路线与落地补记
- [ADR-0178](../../adr/0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md)：本地钱包原生 WYSIWYS 确认面 + 原子批签 + 字段级策略（SIGLA-1492）
- [ADR-0126](../../adr/0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md)：依赖准入判据
- [`contexts/wallet/CONTEXT.md`](../../../contexts/wallet/CONTEXT.md)：术语
- [`docs/spikes/key-vault-rust-expo-module/FINDINGS.md`](../../spikes/key-vault-rust-expo-module/FINDINGS.md)：构建链与设备实测
- [`docs/research/mobile-wallet-key-layer-comparison.md`](../../research/mobile-wallet-key-layer-comparison.md)：五家开源钱包密钥层对照
