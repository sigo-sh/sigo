# 威胁模型

范围：mobile 内置自托管钱包（[ADR-0177](../../adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)）。
覆盖：密钥金库（Rust 核心 + Swift / Kotlin 壳）、`contexts/wallet`、`contexts/account` 的 master 签名门与 agent 托管，以及壳内的钱包屏。
不覆盖：Hyperliquid L1 与 Circle CCTP 合约本身、Privy TEE 内部、外部钱包 App、web 壳。

路径缩写同 [README](./README.md)：`KV/` = `apps/mobile/modules/sigla-key-vault/`，`RS/` = `KV/rust/`，`IOS/` = `KV/ios/`，`AND/` = `KV/android/src/main/java/pro/sigla/keyvault/`。

## 1. 资产

| # | 资产 | 失守后果 | 存放（详见 [密钥生命周期](./key-lifecycle.md)） |
|---|---|---|---|
| A1 | BIP-39 熵（seed） | 该钱包下全部派生地址的全部资金 | iOS Keychain `seed:<vaultId>`（`.userPresence`）/ Android RSA-OAEP 包裹文件 |
| A2 | 派生账户私钥 / 导入私钥（master） | 该地址全部资金；可签任意 HL user-signed action（提现、转账、批准 agent） | 同上，每地址一个条目 `master:<address>` |
| A3 | 静默档 key（HL agent） | 能以该账户名义下单、撤单、改杠杆。**不能**提现或转账，HL 协议不允许 agent 做这类操作 | iOS `WhenPasscodeSetThisDeviceOnly`，无 ACL / Android AES-GCM，`setUnlockedDeviceRequired` |
| A4 | 云备份密码 | 拿到云端文件的人可解密得到 A1 / A2 | 只在原生暂存，不落盘 |
| A5 | 云备份文件 | 离线暴力破解的标靶（Argon2id 128 MiB 抬成本） | iCloud ubiquity container / Drive `appDataFolder` |
| A6 | 签名意图的完整性 | 用户看到的签名内容和实际签名的内容不一致（盲签） | 原生确认面（本地钱包）/ JS 确认面（Privy、外部钱包）+ 原生策略表 |
| A7 | 隐私：地址、持仓、备份明文头 | 关联身份 | App 沙箱 / 云文件明文头（vaultId、kind、时间戳） |

## 2. 攻击者

| # | 攻击者 | 能力假设 |
|---|---|---|
| T1 | **被攻破的 JS 运行时**：npm 供应链投毒、OTA 包被篡改、Hermes heap 被 dump | 可以调用 Expo Module 的全部导出函数，传任意参数；可以渲染任意 RN UI，包括伪造的确认面。**不能**执行原生代码，也不能读 Keychain / Keystore |
| T2 | **同机恶意 App** | 无 root。可以申请无障碍服务（Android），可以读剪贴板（受系统限制），可以截屏或录屏（需要用户授权，或通过投屏） |
| T3 | **拿到解锁手机的人**（短时物理接触） | 知道或不知道设备密码两种情况分开考虑；可以打开 App、操作 UI |
| T4 | **拿到锁定手机或其备份的人** | 有 iTunes / Finder 备份、adb backup、iCloud 设备备份 |
| T5 | **云账户被盗** | 拿到 `.siglabackup` 文件，可做离线暴力破解 |
| T6 | **网络中间人** | 能看到 RPC / HL API 流量（TLS 由系统负责） |
| T7 | **恶意 dApp 或钓鱼 typed data** | 通过 JS（T1）或社工手段诱导用户签名 |
| T8 | **构建供应链**（crates.io、Maven、rustup、EAS 镜像） | 在构建期注入恶意代码 |

## 3. 信任边界

```mermaid
flowchart LR
  subgraph JS["JS 运行时（不可信，T1）"]
    UI[RN 屏 / Privy·外部钱包确认面 Modal]
    ACC[contexts/account<br/>master 门 · agent 托管]
    WAL[contexts/wallet<br/>命令 · 备份状态机]
  end
  subgraph NATIVE["原生进程空间（可信计算基）"]
    SHELL[Swift / Kotlin 壳<br/>Keychain/Keystore · 生物识别 · 原生 view · 原生确认面]
    CORE[Rust 核心<br/>策略表 · 编码哈希 · 签名 · 信封]
  end
  subgraph HW["硬件 / OS"]
    KS[(Keychain / Keystore<br/>SEP · TEE · StrongBox)]
  end
  UI --> ACC --> WAL -->|"typed data / 完整交易 / CCTP 意图 / 地址 / 句柄"| SHELL
  SHELL -->|"地址 / 签名 / 布尔 / 句柄"| WAL
  SHELL <--> CORE
  SHELL <--> KS
```

可信计算基 = Rust 核心 + Swift / Kotlin 壳 + OS 密钥存储。JS 只能拿到地址、签名、布尔与不透明句柄（逐函数核对见 [JS↔native 边界](./js-native-boundary.md)）。

## 4. 威胁 × 控制矩阵

STRIDE 分类：S 冒充 · T 篡改 · R 抵赖 · I 信息泄露 · D 拒绝服务 · E 权限提升。

| # | 威胁 | 类 | 攻击者 | 控制 | 出处 | 残余 |
|---|---|---|---|---|---|---|
| 1 | JS 读出助记词或私钥 | I | T1 | port 上没有任何返回秘密的方法；展示、输入、导出都在原生 view 里完成 | `KV/src/SiglaKeyVault.ts:116-145` | Debug 包的 `debugStageSecretInput` 方向是 JS → 原生，Release 包不编入（iOS）或运行时拒绝（Android） |
| 2 | JS 让原生盲签一个 digest | T/E | T1 | 原生只收完整 typed data 或交易，自己编码哈希；`sign_digest` 不导出 | `RS/src/lib.rs` `sign_digest`（私有，`fn sign_digest`）、`RS/src/batch.rs` `prepare`（digest 只在 Rust 里算）；回归 `RS/tests/batch.rs` `tampering_after_prepare_cannot_reach_the_signature` | — |
| 3 | JS 让原生签策略外的内容（钓鱼 domain、无限额 approve、任意合约） | T/E | T1 / T7 | 三档策略表写在原生里，JS 不能扩展；未知 domain、primaryType、chain、target、selector 一律拒签；approve 额度 ≤ 2^64−1；确认档 HL action 按字段收紧（builder 钉死、收款方硬拦截清单、常量钉死、`UsdSend` 剪除，SIGLA-1499）；CCTP 授权 / 桥 tx 只能经原生意图生成（`ReservedForIntent`，SIGLA-1500） | `RS/src/policy/`；回归 `RS/tests/policy_matrix.rs` | 金额与清单外收款地址仍由用户决定，`TokenDelegate` validator 不钉，制裁检查在 JS（L-4 残余） |
| 4 | JS 用静默档 key 签 master 内容，或用 master key 静默签 | E | T1 | 档位写在 blob 的 role 字节里，`ensure_role_allows` 拒绝跨档 | `RS/src/policy/mod.rs:48-58`；`keys_never_cross_tiers` | blob 没有 MAC，档位完整性依赖存储 ACL（L-11） |
| 5 | JS 伪造确认面（展示 A 内容，实际签 B） | S/T | T1 | 本地钱包：确认档只有 `confirmAndSign` 一个入口，原生整屏确认面（iOS 独立 `UIWindow`、Android 独立 Activity）只渲染 Rust preview 与编译期文案，入参不收展示字段（唯一例外：配对登录批的非签名上下文，标注来源、不与签名字段混排，L-38）；user presence 由该面发起；RN 无法遮挡或叠加（ADR-0178） | `IOS/SigningConfirmationWindow.swift`、`AND/SigningConfirmationActivity.kt`、`*/SigningConfirmationContent.*`；回归 `KV/scripts/confirmation-surface.test.mjs` | **Privy / 外部钱包腿的确认面仍是 RN Modal、JS 解码**（L-1 残余）；两壳内容构建器无跨语言对拍（L-32）；真机防覆盖与防截屏未验（L-13） |
| 6 | JS 拿一次认证去签批次外的动作，或篡改已确认的内容 | E/T | T1 | 原子批签：`prepare_batch` 绑定每步精确 digest，`sign_batch` 没有能送进新内容的参数；句柄一次性、5 min TTL、二次核对地址与角色；一次确认只换一次认证尝试（SIGLA-1500） | `RS/src/batch.rs`；回归 `RS/tests/batch.rs` | 已签后续步骤在前一步广播失败时仍有效（L-30） |
| 7 | 静默档 key 被滥用（下单） | E | T1 | HL 协议层面 agent 不能提现或转账；agent 180 天到期，换新地址；每设备一把 named | ADR-0177 决策 4 | 被攻破的 JS 可以静默下单或撤单。这是 agent 模型的固有代价，不是漏洞 |
| 8 | 无锁屏设备上建钱包 | I | T3 | 设备安全门拒绝创建或导入；iOS 条目 `WhenPasscodeSetThisDeviceOnly`，Android 关闭锁屏即整库作废 | `IOS/DeviceSecurity.swift`、`AND/KeystoreStore.kt:143-181` | 真机未实测（L-13） |
| 9 | 拿到解锁手机的人直接签 master 动作 | E | T3 | 每签 user presence，无缓存（iOS `touchIDAuthenticationAllowableReuseDuration = 0`；Android `setUserAuthenticationParameters(0, …)`） | `IOS/KeychainStore.swift:51-67`；`AND/KeystoreStore.kt:233-245` | 知道设备密码的人可以通过 presence。这是 OS 信任模型的上限 |
| 10 | 拿到解锁手机的人看到隐私界面 | I | T3 | 秘密 view 自带截屏保护；切换器 / 最近任务隐私遮罩恒开；可选 App 锁（后台 ≥ 60 s / 冷启须设备认证，SIGLA-1494） | `apps/mobile/modules/sigla-app-lock/`、`apps/mobile/src/platform/app-lock/` | App 锁默认关；知道设备密码的人可以通过；RN `Modal` 浮在锁屏之上（不含持仓 / 余额） |
| 11 | 从设备备份或迁移里拿到密钥 | I | T4 | iOS `ThisDeviceOnly`、`kSecAttrSynchronizable=false`；Android `allowBackup=false` + `dataExtractionRules` 排除全部 | `IOS/KeychainStore.swift:17-24`；`KV/app.plugin.js:18-46,87-101` | — |
| 12 | 卸载重装后残留的 Keychain 条目被下一位用户复用 | I | T3 / T4 | iOS InstallGuard 在 `willFinishLaunching` 清空本 App 全部 Keychain 条目；Android 卸载时系统删除 Keystore 与文件 | `IOS/InstallGuard.swift` | — |
| 13 | 云文件被离线暴力破解 | I | T5 | 条目 HPKE 封给加密公钥，加密私钥只在密钥文件里：Argon2id t=3、m=128 MiB、p=4 + XChaCha20-Poly1305 封装，密码 ≥9 个字符且 zxcvbn ≥3（ADR-0183 / ADR-0212） | `RS/src/backup_keys.rs`、`RS/src/backup_entry.rs`、`RS/src/password.rs` | 明文头暴露 vaultId（地址）、条目种类与封装时间（助记词名在密文里）。本机只留公钥与签名私钥，失陷也解不开任何备份 |
| 14 | 云文件被篡改、调包或伪造 | T | T5 | 每个条目 Ed25519 签「明文头 ‖ enc ‖ 密文」（`verify_strict`），明文头同时进 HPKE AAD；打开后按秘密重算 vaultId、元数据 / 观察地址里的 vaultId 与头部核对，不符一律同一个 `DecryptionFailed`（无 oracle）。恢复时被拒条目只计数跳过，不拖垮其余 | `RS/src/backup_entry.rs` | 残余：拿到本机签名私钥的攻击者可伪造条目（ADR-0183 决策 2 刻意接受）；同 vaultId 的旧元数据条目可被回放（只回滚名字与隐藏状态） |
| 15 | 截屏或录屏拿到助记词 | I | T2 | iOS 安全文本框画布宿主；Android `FLAG_SECURE` | 见 [截屏保护](./screenshot-protection.md) | iOS 依赖私有视图层级；真机未实测（L-2） |
| 16 | 无障碍服务读到助记词 | I | T2 | — | `contexts/wallet/CONTEXT.md` | **有意不防**：读屏用户也要能抄写（L-9） |
| 17 | 剪贴板残留 | I | T2 | 展示 view 没有复制入口；输入只允许粘贴 | `IOS/SecretInputView.swift:126-131` | 用户粘贴进来的秘密仍留在系统剪贴板（L-10） |
| 18 | 第三方键盘记录输入的助记词 | I | T2 | iOS 秘密输入框恒为 `isSecureTextEntry`，系统只给系统键盘，显示 / 隐藏不关 secure（SIGLA-1494）；Android `IME_FLAG_NO_PERSONALIZED_LEARNING` 等；两端关闭联想、自动纠错 | `IOS/SecretInputView.swift`、`AND/SecretInputView.kt:52-73`；`docs/spikes/ios-secure-entry-keyboard/FINDINGS.md` | Android 的输入法由用户选，无法逐框拒绝第三方输入法 |
| 19 | 内存残留（core dump、内存取证） | I | T3（root） | Rust 全链路 `Zeroizing` / `ZeroizeOnDrop`；编译期断言；确认档 key 只在一次 `confirmAndSign` 内解包、签完即清零 | `RS/src/zeroize_audit.rs`（含 `batch_signing_wraps_the_key_blob`，SIGLA-1500） | Swift `Data` / JVM `ByteArray` / UniFFI `RustBuffer` / zxcvbn 中间串不清零（L-12） |
| 20 | 日志泄露 | I | T1 / T3 | clippy deny `print_stdout`、`print_stderr`、`dbg_macro`；`leak_paths.rs` 扫描源码与依赖清单 | `RS/Cargo.toml:44-54`；`RS/tests/leak_paths.rs` | — |
| 21 | 构建期注入 | T | T8 | 源码构建、不提交二进制；`Cargo.lock` 入库且一律 `--locked`；依赖准入登记 + 闸；CI 跑 `cargo deny check bans sources`（按路径），`advisories` 每周定时 | [依赖清单](./dependencies.md) | gradle 没有 `verification-metadata.xml`（L-14 ②，评估后不做）。rustup 安装器哈希固定与 NDK 钉版本已由 SIGLA-1495 关闭 |
| 22 | 恶意深链或 QR 劫持关联流程 | S | T7 | QR 只装 agent 地址；桌面端必须勾选安全码一致才放行签名；TTL 5 分钟；HL `userRole(agent)` 反查 master | SIGLA-1487 | 用户不核对安全码时可被钓鱼，最坏结果是攻击者的 agent 被批准（只能下单） |
| 23 | 观察账户被误当成可签账户 | E | T1 | watch 来源不构造 `SessionWallet`；写意图进只读说明窗 | SIGLA-1488 | — |
| 24 | HL 主网 / 测试网混签 | T | T1 | `hyperliquidChain` 必须与 domain chainId 匹配 | `RS/src/policy/typed_data.rs:342-345` | — |
| 25 | 拒绝服务：反复弹认证、损坏金库条目 | D | T1 | 删除确认档 key / seed 需要 presence；Android 写入先写临时文件再改名 | `AND/KeystoreStore.kt:69-76` | 被攻破的 JS 可以反复弹认证打扰用户 |

`L-n` 编号见 [已知限制](./known-limitations.md)。

## 5. 设计层面的硬决定（审计员不必再推导）

- **硬件不能托管 secp256k1。** SEP、Keystore、StrongBox 都只支持 P-256，签名私钥必然以明文进入普通进程内存。硬件只能包一层 AES / RSA wrapping key。所以本设计的目标是让明文只出现在原生进程空间、只在签名的那一刻出现，并且随即清零（ADR-0177 背景 §2）。
- **agent 模型是有意的权限下放。** 下单类 action 静默签名是产品需求；风险由 HL 协议的 agent 权限边界兜住（agent 不能提现或转账）。
- **云备份密码就是唯一的门。** 恢复时写入条目不再要 presence，因为恢复本身就是在新设备上建立信任的动作。
