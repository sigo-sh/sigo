# JS ↔ native 边界

**结论：越过边界进 JS 的只有 typed data、交易、地址、签名，外加布尔、备份会话 id 和不透明句柄。没有任何函数把助记词、熵、seed、私钥或 key blob 返回 JS，也没有任何函数接受 JS 传来的 digest。**

JS 门面在 `KV/src/SiglaKeyVault.ts:116-145`（`SiglaKeyVaultNativeModule` 声明；ADR-0178 改形后的行号）。iOS 实现见 `IOS/SiglaKeyVaultModule.swift`，Android 实现见 `AND/SiglaKeyVaultModule.kt`。

## 1. 函数

| 函数 | JS → 原生 | 原生 → JS | 秘密是否过界 |
|---|---|---|---|
| `getDeviceSecurity()` | — | `{passcodeSet, securityLevel, biometry}` | 否 |
| `createMnemonicWallet(wordCount)` | `12 \| 24` | `{vaultId, address, alreadyExisted, backupQueued}` | 否。`backupQueued`（SIGLA-1551）：本机钉着备份密钥（云备份开关开着）且秘密是新落金库的 ⇒ 原生趁熵还在本方法栈里当场封装（HPKE 封给钉住的加密公钥 + 签名私钥签名）写进本机待上传队列，**不再读一次 seed、不弹认证**；JS 只拿到布尔 |
| `importMnemonic(inputHandle)` | 句柄 | 同上 | 否：词由原生 `SecretInputView` 收入；静默封装同 `createMnemonicWallet` |
| `importPrivateKey(inputHandle)` | 句柄 | 同上 | 否：静默封装同 `createMnemonicWallet`（私钥在本方法栈里） |
| `deriveAccount(vaultId, index, reason)` | id、索引、认证面文案 | 地址 | 否 |
| `createSilentKey()` | — | 地址 | 否 |
| `signTypedData(address, typedDataJson)` | **完整 EIP-712 JSON** | 65 B 签名 `r‖s‖v` | 否：哈希在 Rust 里算。**只给静默档 key**（agent 代签），确认档 key 一律 `ERR_VAULT_POLICY_REJECTED` / `ConfirmationRequired`（SIGLA-1502 / 1503，dev 自检 `master-single-sign-rejected`；无独立单测） |
| `confirmAndSign(address, steps[])` | 1–4 步，每步只有 payload：`{kind:"typedData", typedDataJson}` / `{kind:"evmTransaction", transaction: 完整 EIP-1559 字段}` / `{kind:"cctpDepositIntent", intent: {chainId, amount, maxFee, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas}}`（数量为十进制字符串）/ `{kind:"siweLogin", message, requestId}`（构建环境由原生从 iOS `Info.plist` / Android manifest meta-data 读，不是入参；只能是首步，后面至多跟设备 `approveAgent` + `approveBuilderFee`，SIGLA-1630 / 1702）。第三参可空 `pairing`：配对登录批的非签名上下文（`computer` / `city` / `sameNetwork` / `accountName` / `replacedComputer` / `replacedAgentName`，ADR-0208 §3），原生只在 Rust 判定为配对登录的批上渲染并标注来源、其余批带上即拒（L-38）；**其余不收任何展示字段**，Record 外的键解码时丢弃 | 与步骤同序：typed data → 65 B 签名；交易 / CCTP 意图 → `{kind:"evmTransaction", rawTransaction, hash}` | 否：Rust `prepare_batch` 逐步过策略并算 digest → 原生确认面渲染 Rust preview → 一次 user presence → `sign_batch` 只签 prepare 定下的 digest。CCTP 意图的 EIP-3009 授权由 Rust 生成、签名只嵌进 raw tx，不单独出原生（ADR-0178；SIGLA-1500 / 1502 / 1503；入参面守卫 `KV/scripts/confirmation-surface.test.mjs`「JS 入口只收地址、整批步骤与可空的配对上下文」「步骤 Record 只有 payload 字段，配对上下文 Record 字段钉死」） |
| `confirmUserPresence(reason)` | 认证面文案 | void | 否：只弹系统认证、不碰 key（Privy 腿用，L-24） |
| `beginBackupSession(vaultId, reason)` / `beginKeyExportSession(address, reason)` / `endBackupSession(id)` | — | `{sessionId, wordCount}` | 否：词只交给原生 view |
| `listEntries()` | — | `[{kind, id}]`（地址或 vaultId） | 否 |
| `hasSilentKey(address)` | 地址 | `boolean` | 否：只查静默档那一条在不在，不读 key blob、不弹认证。agent 槽位核对用它，不走 `listEntries`（iOS 真机全量 list 扫到确认档会被 SEP 整批拒，SIGLA-1581） |
| `deleteKey` / `deleteSeed` / `destroyWallet` | 地址、id | void | 否 |
| `cloudBackupAvailability()` / `listCloudBackups(interactive)` | — | 提供方、`keyFile`（云端有无密钥文件）、`entries:[{vaultId, kind, sealedAt}]`（明文头） | 否：明文头本就不含秘密（ADR-0183：只有 `vaultId` / 种类 / 封装时间，助记词名在密文里） |
| `enableCloudBackup(passwordHandle, wallets[], watches[], reason)`（ADR-0183，SIGLA-1549） | 密码句柄；每个本地钱包的**非秘密**元数据 `{vaultId, kind, walletName, accounts:[{index, name, hidden}]}`；观察地址 `{address, name}` | `{joined}` | 否：秘密由原生按 `vaultId` 自己从金库读（一次 user presence 读全部，用同一个已认证 `LAContext`），Rust 封装时由秘密自算 `vaultId` 并与元数据声明的核对（不符 ⇒ `WalletMembership`）、种类以金库为准。备份密钥由原生生成（云端已有密钥文件则用密码解开沿用），**签名私钥 blob 与两把公钥只落本机 Keychain / Keystore，不出原生** |
| `backUpWalletToCloud(wallet, reason)`（SIGLA-1549） | 同上一个钱包的元数据 | 无 | 否：一次 user presence 读秘密，用 Keychain 里钉住的公钥与签名私钥封装；不要密码。被攻破的 JS 至多让原生把**金库里已有**的秘密再封一遍给钉住的公钥——封不进 JS 提供的任何内容 |
| `restoreCloudBackups(passwordHandle)`（SIGLA-1549） | 句柄 | `{wallets:[{vaultId, kind, alreadyExisted, walletName?, accounts:[{index, address, name?, hidden}]}], watches:[{address, name?}], rejectedEntries}` | 否：密码解开密钥文件、逐条验签解封全在原生；秘密直接落金库，只回地址与非秘密元数据 |
| `queueCloudBackupEntries(wallets[], watches[], removedWatches[])`（SIGLA-1551） | 本地钱包的**非秘密**元数据（同 `enableCloudBackup`）、观察地址 `{address, name}`、要删的观察地址 | 无 | 否：只封非秘密元数据与观察地址（用 Keychain / Keystore 里钉住的公钥 + 签名私钥，**不读任何秘密、不弹认证**），写进本机待上传队列，不碰云端。元数据的 `vaultId` 必须是金库里的钱包且种类一致（`requireWallet`），被攻破的 JS 不能给别的 `vaultId` 写元数据；要删的观察地址必须是 `0x` + 40 位十六进制（拼文件名前校验，防路径穿越）。残余：被攻破的 JS 可借此往**自己的**云备份里写签名合法的观察地址 / 改账户名与隐藏状态（非秘密，恢复后可见可改），接受——与 ADR-0183 决策 2 已接受的「拿到签名私钥能伪造条目」同级且更窄（拿不到签名私钥本身） |
| `flushCloudBackupQueue()`（SIGLA-1551） | 无 | `{uploaded:[{vaultId, kind, removal}], pending:[…]}`（明文头） | 否：只把队列里已封好的字节搬上云端 / 删云端观察文件，不读秘密、不弹认证、不拉起云端授权面；云端失败不抛，没传成的留在队列。队列落 App 沙盒（iOS Application Support、排除出设备备份；Android `noBackupFilesDir`），内容与云端同样只有备份密码解得开 |
| `deleteCloudBackup(vaultId, interactive)` | 钱包地址 + 布尔（Android 缺授权时是否拉起授权面） | 无 | 否：先撤本机待上传队列里它的两个条目，再删该钱包的秘密与元数据两个云端文件，不碰本机金库；JS 被攻破可借此删云端备份（不可借此读任何秘密），接受——删除不泄露、本机钱包不受影响 |
| `disableCloudBackup()`（SIGLA-1550） | 无 | 无 | 否：删云端全部备份文件（条目在先、密钥文件最后）与本机备份密钥（钉住的公钥 + 签名私钥）、清空本机待上传队列，不读任何秘密、不碰金库条目；JS 被攻破可借此删掉整套云端备份并让本机停止备份（不可借此读任何秘密），接受——同 `deleteCloudBackup`，删除不泄露、本机钱包不受影响，状态如实回退、收款硬门随之生效 |
| `verifyBackupPassword(passwordHandle)`（SIGLA-1552） | 句柄 | 无 | 否：原生读云端密钥文件，用密码解开并核对解出的公钥对 = 本机钉住的那套（错误密码 / 篡改 / 被换成别的一套同一个 `ERR_VAULT_DECRYPTION_FAILED`，无 oracle）；解开的私钥只活在 Rust `UnlockedBackupKeys` 对象里，不读金库秘密、不弹认证、不写云端 |
| `changeBackupPassword(currentHandle, nextHandle)`（SIGLA-1552） | 两个句柄 | 无 | 否：先判新密码策略（弱 ⇒ 不跑 KDF），当前密码解开密钥文件（同验证的核对）→ Rust `rewrap_key_file` 用新密码重封同两把私钥，原生写回密钥文件；条目不动、不读金库秘密、不弹认证。JS 被攻破且拿到当前密码可借此改掉密码（拿到密码本就能恢复全部，不扩大面） |
| `resetBackupPassword(passwordHandle, wallets[], watches[], reason)`（SIGLA-1552） | 新密码句柄；元数据与观察地址同 `enableCloudBackup` | `{removedEntries, leftoverEntries}` | 否：同 `enableCloudBackup` 的封装路径（秘密由原生按 `vaultId` 自读，一次 user presence；`WalletMembership` 核对），只是密钥恒新生成、不要旧密码；先上传条目、新密钥文件最后写（提交点），再钉新公钥、清队列，最后删云端其余（旧密钥封的）条目。JS 被攻破可借此在用户确认一次认证后换掉整套云端备份的密码并删掉本机没有的旧条目（不可借此读任何秘密）；与 `disableCloudBackup` 同级（删除 / 改写不泄露），需用户过 user presence |
| `discardSecretInput(handle)` | 句柄 | 无 | 否：释放并清零 |
| `debugStageSecretInput(kind, secret)` | ⚠️ **秘密明文，方向 JS → 原生** | 句柄 | 只在 Debug 包里存在：iOS 用 `#if DEBUG` 不编入 Release；Android 在 Release 包里检查 `FLAG_DEBUGGABLE`，调用即抛 `ERR_VAULT_DEVICE_UNSUPPORTED`。用途是 dev 自检页注入公开测试向量 |

UniFFI 导出了 `key_info`，但 Expo Module 没有暴露它，JS 调不到。非对称备份的 UniFFI 出口（`create_backup_keys` / `unlock_backup_keys` / `seal_backup_*` / `inspect_backup_entry` / `UnlockedBackupKeys`）只由两壳原生内部调用，Expo Module 不暴露。对称信封格式（`seal_backup` / `open_backup` / `seal_cloud_backup` / `reseal_cloud_backup_if_stale` …）已随 SIGLA-1549 整体删除（ADR-0183 决策 7）。

**静默上传路径（审计要点，SIGLA-1542 交接）**：秘密只在两个时机被封装——打开开关（一次 user presence 读出全部）与开关开着时补一个钱包（一次 user presence 读那一个）；签名私钥 blob 与秘密只在原生方法栈里流转，任何出口都不把它们交给 JS。若 JS 拿得到签名私钥 blob，被攻破的 JS 就能封入一条签名合法的攻击者助记词——这正是不提供该出口的理由。

## 2. 原生 view

| View | Props（JS → 原生） | 事件（原生 → JS） |
|---|---|---|
| `MnemonicDisplayView` | `sessionId`、颜色 | `onSessionError{code}` |
| `MnemonicVerifyView` | `sessionId`、抽查位置 `positions[]`、本地化提示文案、颜色 | `onResult{passed}`、`onSessionError{code}` |
| `SecretInputView` | `kind`、placeholder、颜色 | `onInputState{empty, valid}`；view 函数 `stage() → 句柄`、`clear()` |
| `PasswordInputView` | `mode`、placeholder、颜色 | `onPasswordState{empty, longEnough, score, strong, confirmEmpty, matches, valid}`；`stage()`、`clear()` |

句柄的约束：一次性（**例外**：`backupPassword` 种类是借用语义——封装 / 校验 / 打开不消耗它，一次输入驱动多个钱包的重封 / 恢复，持有者用 `discardSecretInput` 释放；JS 仍拿不到密码本身，TTL 同为 5 分钟），TTL 5 分钟，种类不符时丢弃并清零（`IOS/SecretInputStore.swift`、`AND/SecretInputStore.kt`）。

## 3. 如实列出的边界泄漏（非秘密，但审计员应知道）

1. **密码强度逐键外泄**：`score`（0–4）与 `longEnough` 每次按键都会发给 JS。这是一条低带宽侧信道，对攻击者的用处是推断密码长度和强度区间（L-20）。
2. **被签名的内容本身来自 JS**。原生能保证的是：内容在策略表允许的范围内（含字段级约束，L-4）、签名的就是收到的这份内容，且本地钱包确认档签名前用户在原生确认面上看到的就是 Rust 将要签的内容（ADR-0178）。原生不能判断这份内容是否是用户「想要」的（如金额、清单外收款方），只能如实展示。Privy / 外部钱包腿的确认面仍由 JS 渲染（L-1）。
3. **错误 detail 带结构信息**：例如 `UnknownWord:<index>` 只给出位置，不回显单词；策略拒签时给出原因码；`InvalidTypedData` 带 serde 错误文本。这些都不含秘密（`RS/src/error.rs`、`IOS/VaultError.swift:56-72`）。
4. **云恢复返回 `metadataJson`**：内容是昵称和派生索引。
5. **确认面字段**：原生确认面只渲染 Rust `PreparedBatch.steps()` 的 preview（地址已渲染为 EIP-55）、编译期生成的文案（`IOS/NativeSigningStrings.swift`、`AND/NativeSigningStrings.kt`）与原生自己的判定（agent 是否本机静默档 key）。JS 改不了其中任何一样；连文案语言也取系统 locale、不取 JS 侧的 App 内语言（L-33）。守卫：`KV/scripts/confirmation-surface.test.mjs`、`gen-native-strings.test.mjs`「JS 运行时与原生确认面文案隔离」（SIGLA-1501 ~ 1503）。策略拒签时不亮确认面，`PolicyRejection` 名作为 detail 回 JS。

## 4. 如何复核

```bash
# 导出面：JS 门面声明与两端模块定义逐一比对
sed -n 116,145p apps/mobile/modules/sigla-key-vault/src/SiglaKeyVault.ts
grep -n 'AsyncFunction\|Function(\|View(' apps/mobile/modules/sigla-key-vault/ios/SiglaKeyVaultModule.swift \
  apps/mobile/modules/sigla-key-vault/android/src/main/java/pro/sigla/keyvault/SiglaKeyVaultModule.kt
# 签名入口只有 sign_digest 一处，且不导出
grep -n 'fn sign_digest\|#\[uniffi::export\]' apps/mobile/modules/sigla-key-vault/rust/src/lib.rs
```
