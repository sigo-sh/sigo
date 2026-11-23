# 密钥生命周期

路径缩写见 [README](./README.md)。行号对应审计快照提交（README「快照」一节）。

## 1. 总图

```mermaid
flowchart TD
  subgraph Gen["生成（Rust OsRng → iOS SecRandomCopyBytes / Android getrandom）"]
    E[BIP-39 熵 16/32 B<br/>RS/src/mnemonic.rs:21-30]
    S[静默档 key 32 B<br/>RS/src/key.rs:67-69]
  end
  subgraph Import["导入（原生 SecretInputView → 一次性句柄，TTL 5 min）"]
    IM[助记词] --> E
    IK[私钥 hex] --> MK
  end
  E -->|"PBKDF2-HMAC-SHA512 ×2048（临时，Zeroizing 64 B）"| SEED64[BIP-39 seed]
  SEED64 -->|"自写 BIP-32 m/44'/60'/0'/0/i<br/>RS/src/hd.rs:99-107"| MK[master 私钥<br/>blob = BKV‖01‖role‖sk]
  E -->|"落盘 seed:&lt;vaultId&gt;<br/>（确认档 ACL）"| STORE[(Keychain / Keystore)]
  MK -->|"落盘 master:&lt;address&gt;<br/>（确认档 ACL）"| STORE
  S -->|"落盘 silent:&lt;address&gt;<br/>（无 presence）"| STORE
  STORE -->|"每签：presence → 解包 → Rust 签 → 清零"| SIGN[签名]
  E -->|"备份会话 / 云备份封装"| BK[手抄 view / 云信封]
  BK -->|"恢复：密码 → 开信封 → 重算 vaultId → 按索引重派生"| E
  STORE -->|"deleteKey / destroyWallet / 关锁屏 / 卸载"| DEL[销毁]
```

**不变量：**

- 日常签名不解封 seed。每个派生地址的私钥单独落盘，seed 只在派生、备份、导出、删除这几个动作里出场。
- 64 字节 BIP-39 seed 从不落盘，只存熵（`RS/src/mnemonic.rs:3-4`）。
- 静默档 key 只能随机生成：不从 seed 派生，不备份，不可导出（`RS/src/lib.rs:123-126,137-144`）。

## 2. 逐类密钥

| 秘密 | 生成 | 存储 | 每次使用 | 清零 | 删除 | 备份 |
|---|---|---|---|---|---|---|
| **BIP-39 熵** | `generate_mnemonic_entropy`（`RS/src/lib.rs:85-88`），只允许 12 / 24 词 | iOS Keychain `seed:<vaultId>`，确认档 ACL / Android `noBackupFilesDir/sigla-key-vault/seed_<id>.bin`，RSA-OAEP 包裹 | 派生、备份会话、云备份、删除证明时读取，每次一次 presence | Rust `Zeroizing`；iOS `defer entropy.wipe()`（`IOS/KeyVaultService.swift:37,72-73`）；Android `fill(0)`（`AND/KeyVaultService.kt:44,100`） | `deleteSeed` / `destroyWallet`（要 presence） | 云信封 `kind: seed` |
| **BIP-39 seed（64 B）** | PBKDF2-HMAC-SHA512 ×2048，passphrase 为空（`RS/src/mnemonic.rs:53-57`） | 从不持久化 | — | `Zeroizing<[u8;64]>`（`RS/src/lib.rs:110`） | — | — |
| **派生 master 私钥** | 自写 BIP-32（`RS/src/hd.rs`），中间值全部 `Zeroizing`。没用 RustCrypto `bip32` crate，因为它的 chain code 不清零且 derive 了 Debug | blob `b"BKV"‖0x01‖role‖sk`（`RS/src/key.rs:21-23,75-92`），条目 `master:<address>` | `readKey` 解包（`IOS/KeyVaultService.swift:390-400`、`AND/KeyVaultService.kt:424-445`），用完清零 | `VaultKey: ZeroizeOnDrop`；壳侧 `defer blob.wipe()` / `fill(0)` | `deleteKey`（要 presence） | 不备份，从 seed 重新派生 |
| **导入私钥** | `SecretInputView` → 原生解析 hex → `import_master_key`（`RS/src/lib.rs:116-120`） | 同上，vaultId = 地址 | 同上 | 输入、私钥、blob 三处清零 | 只能经 `destroyWallet` | 云信封 `kind: importedKey` |
| **静默档 key** | `VaultKey::random(Silent)` | iOS `WhenPasscodeSetThisDeviceOnly`，无 ACL（`IOS/KeychainStore.swift:39-41`）/ Android AES-256-GCM，`setUnlockedDeviceRequired(true)`，不要求认证（`AND/KeystoreStore.kt:211-227`） | 无需认证 | 同上 | `deleteKey`（不弹认证）；续期时换新 key、销毁旧 key | 永不 |
| **iOS 数据保护 key** | 系统（SEP） | 硬件 | — | — | 关闭设备密码时系统删除 `WhenPasscodeSet` 条目 | — |
| **Android wrapping key** | `sigla.vault.silent.v1`（AES-256-GCM）、`sigla.vault.master.v1`（RSA-2048 OAEP，SHA-256 / MGF1-SHA1）；先试 StrongBox，失败回退 TEE（`AND/KeystoreStore.kt:255-264`） | 硬件 | master：BiometricPrompt + `CryptoObject` 认证 RSA cipher | — | `purgeAll()`（关锁屏或 key 永久作废时） | — |
| **Android 每条目 DEK** | `SecureRandom` 32 B | `0x02‖len‖wrapped‖iv‖ct` | 认证后解包 | `dek.fill(0)` | 随文件删 | — |
| **备份密码** | `PasswordInputView` | 只在原生暂存（一次性句柄）；不落盘；关闭自动填充，不进系统密码管理器 | 封装或打开时取一次 | 壳侧 `wipe()` / `fill(0)`；Rust `Zeroizing<String>` + NFC（`RS/src/password.rs:26-31`） | — | — |
| **Argon2 派生 key** | Argon2id v0x13，t=3、m=128 MiB、p=4，32 B | 只在内存 | — | `Zeroizing<[u8;32]>`；argon2 `zeroize` feature 清工作内存 | — | — |
| **原子批签句柄**（`PreparedBatch`，ADR-0178） | `confirmAndSign` 内 Rust `prepare_batch`（1–4 步） | 只存公开内容：每步 preview 与 digest、签名者地址与角色，**不含 key**（`RS/src/batch.rs`） | 原生确认面确认 → 一次 user presence → 读一次确认档 key → `sign_batch` 签完整批（iOS 用确认面发起认证的同一个 `LAContext` 读条目；Android `CryptoObject` 在确认面呈现前 init、认证后解包） | key blob 进 `sign_batch` 即包 `Zeroizing`，`VaultKey` 签完即 drop；壳侧 `defer blob.wipe()` / `fill(0)`（`zeroize_audit.rs` `batch_signing_wraps_the_key_blob`） | 句柄一次性（失败的尝试同样作废）、5 min TTL；确认面同时收回 | — |
| **备份 / 导出会话** | `beginBackupSession` / `beginKeyExportSession`（TTL 10 min） | 内存表 | view 逐格取词，现算平台 String | `end` 时清零 | 过期清除 | — |

## 3. 存储 ACL

### iOS（`IOS/KeychainStore.swift`）

- `kSecClassGenericPassword`；service `pro.sigla.keyvault.v1`；`kSecAttrSynchronizable=false`；不设 access group。
- seed / master：`SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence)`。这里有意不用 `biometryCurrentSet`：重新录入生物识别不应让钥匙作废，用户可以回退到设备密码。
- 读取：先显式 `LAContext.evaluatePolicy(.deviceOwnerAuthentication)`，`touchIDAuthenticationAllowableReuseDuration = 0`，再把同一个 context 作为 `kSecUseAuthenticationContext` 传入。确认档签名时这一步由原生签名确认面在用户点确认后发起（`IOS/SigningConfirmationWindow.swift`），认证过的 context 只用于本次读取（ADR-0178）。真机上条目 ACL 由 SEP 强制执行；模拟器不强制 ACL，显式认证这一步让两种环境的认证面一致。

### Android（`AND/KeystoreStore.kt`）

- API ≥30 才允许建本地钱包（App 本身 minSdk 24）。
- 确认档：RSA-2048 OAEP 混合加密。公钥加密不需要认证，所以写入不弹窗；读取每次都要认证。参数：`setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG | AUTH_DEVICE_CREDENTIAL)`、`setInvalidatedByBiometricEnrollment(false)`、`setUnlockedDeviceRequired(true)`。
- 每次存储访问前都调用 `enforcePasscodeInvariant()`：设备已无锁屏，或 master wrapping key 抛 `KeyPermanentlyInvalidatedException`，就 `purgeAll()`。这一步与 iOS「关密码即删条目」对齐。
- 安全级别：生成探针 key，读 `KeyInfo.securityLevel`，取两把 wrapping key 中较弱的一档。软件级在「可调试包 + 模拟器」上报 `software` 并放行创建；其余构建上报 `softwareRefused` 并拒建（SIGLA-1512）。

## 4. 备份状态机（`contexts/wallet/src/domain/localWallet.ts`）

```mermaid
stateDiagram-v2
  [*] --> unbacked: 新建 / 导入私钥
  [*] --> manualVerified: 导入助记词
  unbacked --> manualVerified: 手抄 + 3 处抽查通过
  unbacked --> cloudBacked: enableCloudBackup / backUpWalletToCloud / restoreCloudBackups / resetBackupPassword 成功
  manualVerified --> fullyBacked: 同上
  cloudBacked --> fullyBacked: 手抄抽查通过
  cloudBacked --> unbacked: 清单读成功且秘密条目或密钥文件不在
  fullyBacked --> manualVerified: 清单读成功且秘密条目或密钥文件不在
  note right of unbacked: isBackedUp = false → 不展示收款地址（资金入口硬门）
```

清单读取失败（离线、没登录、缺授权）时一律不回退。

## 5. 恢复与重装

- **云恢复**：设备安全门 → 原生读文件 → 用密码打开（错误密码、篡改、明文头与秘密不一致，统一返回 `DecryptionFailed`）→ `persistSeed`（index-0 写失败则回滚 seed）→ 按元数据里的索引（并上 0）逐个派生落盘。写入条目不需要 presence，密码就是门。静默档 key 不在备份里，所以恢复后必须重新 Enable Trading，agent 地址一定换新。
- **卸载重装 = 新设备**：
  - iOS 由 `InstallGuard`（`willFinishLaunching`）处理：UserDefaults 安装标记缺失且沙箱为空时，删除本 App 全部 Keychain 类条目（含 Privy 等第三方 SDK 写入的条目）；沙箱有旧数据时只补写标记。
  - Android 由系统处理：卸载即删 Keystore 与应用文件，`allowBackup=false` 保证重装时不恢复。

## 6. 销毁路径汇总

| 触发 | iOS | Android |
|---|---|---|
| `deleteKey`（移除派生账户） | master 先读一次当作认证证明，再删；silent 直接删 | 同 |
| `destroyWallet` | 一次 presence；先用派生地址核对 `addresses` 确属本钱包（index 0..<10），再逐条删 | 同 |
| 关闭设备密码 / 锁屏 | 系统删除 `WhenPasscodeSet` 条目 | `enforcePasscodeInvariant` → `purgeAll` |
| 卸载 | InstallGuard 在下次安装首启时清理 | 系统删除 |
| 一次 `confirmAndSign` 结束（签完 / 取消 / 认证失败 / 5 min 超时） | `LAContext` 随调用释放；key blob `wipe()` | 解包出的 key `fill(0)`，不跨调用持有 |
