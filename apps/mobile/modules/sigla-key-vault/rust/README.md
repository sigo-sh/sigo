# sigla_key_vault（Rust 核心）

mobile 内置钱包唯一的密码学实现（[ADR-0177](../../../../../docs/adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md) 决策 2 / 3），经 UniFFI 出 Swift / Kotlin 绑定。无存储、无 UI——Keychain / Keystore ACL、生物识别、原生 view 归 Swift / Kotlin 壳（`../ios`、`../android`，SIGLA-1479）。

工具链版本钉在 `rust-toolchain.toml`（本机与 EAS 同一版本）。**平时不用手跑构建脚本**：iOS 由 `scripts/ensure-ios.sh` 按 `scripts/fingerprint.sh` 判陈旧、陈旧才调 `build-ios.sh`，podspec 在 `pod install` 求值期与每次 xcodebuild 的 script phase 各调一次（改了 `src/*.rs` 不必重跑 `pod install`）；Android 的 gradle 任务 `buildRustCore` 挂在 `preBuild` 前按输入判 up-to-date。EAS 云端由 `apps/mobile/package.json` 的 `eas-build-pre-install` 调 `scripts/eas-build-pre-install.sh` 只装工具链（rustup-init 钉版本 + sha256 校验）、不走 cache（实测数字见 `docs/spikes/key-vault-rust-expo-module/FINDINGS.md` §10）。

## 命令

```bash
cargo test                                   # 全部用例（含 viem 向量、策略矩阵、云备份向量、zeroize、泄漏路径闸）
cargo clippy --all-targets -- -D warnings    # 零警告；print_stdout / print_stderr / dbg_macro / unwrap 为 deny
cargo fmt --check
node scripts/gen-viem-vectors.mjs            # 重生成 fixtures/viem-vectors.json（升 viem 后重跑，diff 应只有 generatedBy）
scripts/build-ios.sh [debug|release]         # staticlib ×2 → Swift 绑定 → xcframework（产物 gitignored；pod install 自动调）
scripts/build-android.sh [debug|release]     # cargo-ndk 四 ABI → jniLibs + Kotlin 绑定（产物 gitignored；gradle preBuild 自动调；ANDROID_ABIS 可收窄）
```

## 对外面（UniFFI）

| 组 | 函数 |
|---|---|
| 助记词 | `generate_mnemonic_entropy(12 \| 24)` · `mnemonic_entropy_from_phrase` · `mnemonic_words` |
| key | `derive_master_key(entropy, index)`（`m/44'/60'/0'/0/i`）· `import_master_key` · `generate_silent_key` · `key_info` · `export_private_key`（仅 master） |
| 签名 | `sign_typed_data`（两壳只用于静默档 agent 单签；单条 `preview_*` / `sign_evm_transaction` 已撤出 FFI，仅留 `testing` 测试入口，SIGLA-1503） |
| 原子批签 | `prepare_batch(signer, role, steps) -> PreparedBatch`（`steps()` = 每步 preview + 绑定 digest）· `sign_batch(prepared, key_blob) -> [StepSignature]` |
| 建号登录预授权（SIG-232，ADR-0362） | `account_creation_summary()`（建号确认面的意图摘要）· `login_preauthorization_ttl_ms()` · `issue_login_preauthorization(signer) -> LoginPreauthorization`（`signer_address()` · `revoke()`）· `sign_preauthorized_login(preauthorization, steps, key_blob) -> [StepSignature]` |
| 密码策略 | `assess_backup_password`（≥ 12 字符 + zxcvbn ≥ 3，原生密码 view 逐键调） |
| 非对称云备份（ADR-0183） | `create_backup_keys(password)` · `unlock_backup_keys(key_file, password, pinned?) -> UnlockedBackupKeys`（`public_keys()` · `signing_key_blob()` · `rewrap_key_file(new_password)` · `open_entry(file)`）· `seal_backup_secret` · `seal_backup_wallet_metadata` · `inspect_backup_entry`（明文头，不要密码） |

- 壳落盘的是**熵**与 **key blob**（`b"BKV" ‖ version ‖ role ‖ 32 B 私钥`）。档位写在 blob 里，壳没有「换档再签」的入口。
- 签名入口收**完整** typed data JSON / EIP-1559 交易字段，原生自己编码哈希；**没有收 digest 的入口**。
- `prepare_batch` 只要地址 + 角色、不碰私钥（读私钥要过 user presence，确认面必须先于它）；`sign_typed_data` 内部重新评估一遍策略。
- **原子批签**（SIGLA-1500，`src/batch.rs`）：`prepare_batch` 收整批完整 payload（`BatchStep` = `TypedData` / `EvmTransaction` / `CctpDepositIntent` / `SiweLogin` / `BotAgentApproval`，1–4 步），逐步过策略、任一步拒 ⇒ 整批拒，返回不透明句柄 `PreparedBatch`；待签内容只住在 Rust 里。`sign_batch` 只收句柄 + key blob（没有能送进新内容的参数），只签 prepare 时定下的 digest、整批成功才返回；句柄一次性（含失败的尝试）、5 min 内有效，key 的地址 / 角色须与 prepare 时一致（`SignerMismatch`）。扫码配对登录批（`siweLogin` [+ 设备 `approveAgent`] [+ `approveBuilderFee`]）的首步带 `PreviewNote::PairingLogin`（签名者 + 设备 agent 地址 / 名字 / 到期 + 是否带 builder fee），原生面据此出配对样式一屏（ADR-0208 §3，SIGLA-1737）。
- **建号登录预授权**（SIG-232，`src/preauthorization.rs`）：建号确认面（`IntentKind::CreateAccountAndSignIn`）通过后壳为刚加进本机的那一个 master 地址签发预授权，凭它签 SIWE 不再弹确认面。只能签恰好一步 `SiweLogin`（`InvalidBatch`），规范原文按预授权地址重建逐字节比对（`LoginNotAllowed`），key 须是那把 master（`SignerMismatch`），签发后 60 s 内（`BatchExpired`）、一次性（`BatchConsumed`）；任何一次尝试（含被拒）先作废预授权。签发不读私钥、不认证——「确认确实发生过」由原生壳保证（确认面 + 同一 `LAContext`）。
- **CCTP 入金意图**（`src/policy/cctp.rs`）：JS 只交金额、maxFee、Arbitrum chainId、nonce、gas 三项；原生生成 EIP-3009 `ReceiveWithAuthorization`（OS CSPRNG nonce，`validAfter` = 原生时钟 − 10 min、`validBefore` = + 30 min）→ 签 → 按 `DepositExecutor` 同形组装 `batchDepositForBurnWithAuth` calldata（domain 19、forwarder、hookData 收款方 = 签名者）→ 签交易，只交出 raw tx 与 tx hash。确认面字段：金额、maxFee、收款方、gas 三项与最大 gas 成本。

## 签名策略三档

表外一律拒签（`PolicyRejection`），同一把 key 永不跨档（`Master` 只签确认档 + EVM 交易档，`Silent` 只签静默档）。

- **静默档**：`Exchange` v1 / chainId 1337 / 0x0 × `Agent`（HL L1 phantom agent）。
- **确认档**：`HyperliquidSignTransaction` v1 / 42161·421614 / 0x0 × 放行清单里的 user-signed action（结构定义逐字比对规范 `encodeType`，`hyperliquidChain` 必须与 chainId 配对）。清单见 `src/policy/typed_data.rs`。JS 递入的 `USD Coin` domain（EIP-3009 授权）一律拒（`ReservedForIntent`），只能经 CCTP 入金意图在原生侧生成。
  - **字段级约束**（SIGLA-1499，父票 SIGLA-1492 字段约束表）：`ApproveBuilderFee` 钉死 Sigla builder（按网络）+ `maxFeeRate` 精确 `"0.05%"`（`BuilderNotAllowed`）；`ApproveAgent.agentName` = `sigla-mobile valid_until <13 位>` 且到期 ∈ 原生时钟 + 180 天 ± 10 min（`AgentNotAllowed`）；`sigla-bot valid_until <13 位>` 只经 `BotAgentApproval` 批步骤放行（SIGLA-1828，`src/policy/bot_authorization.rs`）：服务端 `BotAgentAuthorization` 请求原文 + EIP-712 attestation（domain `{name: "Sigla Bot", version: "1"}`），签发地址 ∈ `registry.rs` 按网络登记表（编译期常量，「当前 + 下一把」），`master` = 签名者、`agentAddress` / 完整 `agentName` / 网络与请求逐字相等、请求多字段即拒、`expiresAt − issuedAt ≤ 10 min`、原生时钟 ∈ `[issuedAt − 60 s, expiresAt]`、`validUntil` ≤ activate / rotate 90 天 · revoke 10 min；不附 attestation 的 `sigla-bot` 一律拒，attestation 不为别的名字 / 动作背书；批形状只许 `[bot]` 或 `[bot 激活 / 续签, 同网 approveBuilderFee]`；确认面据 `PreviewNote::BotAgentAuthorization` 换 bot 专属文案（`AgentNotAllowed`）；`Withdraw` / `SpotSend` / `SendToEvmWithData.destinationRecipient` / 非 system address 的 `SendAsset.destination` 过目的地址硬拦截清单——零地址、system address、两网全部协议合约、签名者本人，格式非法同拒（`DestinationBlocked`）；`SendAsset.fromSubAccount` = `""`，到 system address 时要求 spot→spot 并给确认面 `PreviewNote::OwnHyperEvmDestination`；`SendToEvmWithData` 除金额 / 收款方 / `sourceDex`（`"spot"` 或 `""`）外全钉；`UserSetAbstraction.user` = 签名者。`UsdSend` 已剪出放行表。
  - 时钟只认原生系统时钟（`SystemTime`），FFI 上没有可指定时钟的入口；`sigla_key_vault::testing::*_at` 是给 Rust 测试注入向量时钟的，不经 UniFFI 导出。
- **原生确认面文案**（SIGLA-1501）：`SigningPreview.action` / 字段名 / `PreviewNote` 的展示文案住 `../i18n/native-signing/<locale>.json`（locale 全集同 `@sigla/i18n-locales`），`pnpm --filter mobile native-strings:gen` 生成 `ios/NativeSigningStrings.swift` 与 `android/.../NativeSigningStrings.kt`（入库、编译期常量，JS 无读写口；CI `native-strings:check` 比对）。改放行表（加 / 剪动作、改预览字段名、加 `PreviewNote` 变体）必须同步文案，否则 `tests/native_strings.rs` 红。
- **EVM 交易档**：与 `contexts/funds` 入金路线实际发出的交易逐条对应、每条钉死 `to`（无通配；ERC-20 → system address 因无法核对 token 合约而不放行；CCTP extension 只经入金意图，JS 递入即 `ReservedForIntent`），`gasLimit` ≤ 1,000,000 且 gas 三项与最大 gas 成本进确认面。白名单表见 `src/policy/evm.rs` 文件头；地址真源 `src/policy/registry.rs`（与 `NetworkConfig.ts` 同值，`../src/policyRegistryParity.test.ts` 对拍）。

## 备份密码

密码 NFC 规范化后过策略（≥ 12 字符 + zxcvbn 评分 ≥ 3，`src/password.rs`），原生密码 view 逐键调 `assess_backup_password`，封装密钥文件前再判一次，不过即 `WeakPassword`、什么都不封。KDF 参数（Argon2id t=3、m=128 MiB、p=4、salt 16 B）与上下界在 `src/kdf.rs` 一份。

## 非对称云备份（ADR-0183，SIGLA-1542）

唯一格式（对称信封 / 云备份文件 v1·v2 已随 SIGLA-1549 接壳整体删除，ADR-0183 决策 7）：

- **密钥文件**（`src/backup_keys.rs`）：开开关时生成 X25519（HPKE）加密密钥对 + Ed25519 签名密钥对，两把私钥经 Argon2id（参数与上面同一份，`src/kdf.rs`）+ XChaCha20-Poly1305 封装，两把公钥在明文头、进 AAD。打开后由私钥重算公钥与头部比对，给了 `pinned` 再与钉住的比对；错误密码 / 篡改 / 公钥对不符同返 `DecryptionFailed`。改密码 = `rewrap_key_file` 用新密码重封同一对私钥，条目不动。解开的私钥只住在 `UnlockedBackupKeys` 里，唯一出 FFI 的是签名私钥 blob（`b"BBS" ‖ version ‖ 32 B 种子`，新设备恢复后存 Keychain）。
- **条目**（`src/backup_entry.rs`）：种类 `seed` / `importedKey`（秘密）· `walletMetadata`（派生索引 / 账户名 / 隐藏 / 助记词名）。条目 = HPKE（RFC 9180 base，DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20-Poly1305，`info` 绑格式版本）封给钉住的加密公钥 + Ed25519 对「明文头 ‖ enc ‖ 密文」签名；明文头只有 `vaultId` / 种类 / 封装时间（+ 格式 / 版本 / 套件名），同时作 AAD。封装时间取原生时钟。打开 = 验签（`verify_strict`）→ 解封 → 秘密重算 `vaultId` / 元数据里的 `vaultId` 与头部比对，任何一步不过 ⇒ `DecryptionFailed`。
- **FFI 不封 / 不签任意内容**：秘密只收合法长度的熵 / 私钥（`vaultId` 自算），元数据是有界记录（索引 ≤ 10 个且不重复、名字 ≤ 24 字符；导入私钥恰一个 index 0、不可隐藏、无助记词名）。出口参数表由 `tests/leak_paths.rs::backup_ffi_cannot_seal_or_sign_arbitrary_content` 钉死，Ed25519 签名只在 `backup_entry::seal` 一处。
- `fixtures/cloud-backup-vectors.json` 是新格式契约：`keyFile` / `rewrappedKeyFile` / `cases` / `rejectedCases` 由 `tests/cloud_backup_vectors.rs` 生成（`SIGLA_REGEN_CLOUD_BACKUP_VECTORS=1`），`deviceCases` 是 App 在设备上打开 iCloud 开关实封的文件原样入库（SIGLA-1549，见文件内 `deviceCasesNote`）。
- 壳的文件布局：`backup-keys.siglabackup`（密钥文件）· `<vaultId>.secret.siglabackup` · `<vaultId>.wallet.siglabackup`；壳按 `inspect_backup_entry` 的明文头命名、读回时头与文件名对不上的不认。签名私钥 blob 与两把公钥只存本机 Keychain / Keystore（无 user presence），不出原生。

## 测试向量

`fixtures/bot-authorization-vectors.json`（`node scripts/gen-bot-authorization-vectors.mjs` 生成，anvil #2 测试签发 key）是 Bot 授权 attestation 契约：`tests/bot_authorization.rs` 对拍 digest 与签发地址，`contexts/bot` 的 `agentAuthorizationVectors.test.ts` 用服务端真源常量再核同一份。`fixtures/viem-vectors.json` 由 viem + `@nktkas/hyperliquid`（版本见文件 `generatedBy`）一次生成入库；`hl-sdk-*` 是 SDK 按各 executor 实际调用形态签出的 user-signed typed data（「合法调用形态仍放行」的判据），`clockMs` 是评估 `agentName` 到期窗口用的向量时钟，私钥全部为公开测试私钥（anvil / BIP-39 测试助记词）。`tests/viem_vectors.rs` 逐字节对拍：BIP-39 熵与 seed、BIP-32 派生地址与私钥、EIP-712 哈希与签名（含 recid）、EIP-1559 未签名 / 已签名编码与交易哈希、CCTP 入金意图组装出的授权 digest 与整笔已签交易（`cctpDepositIntents`，授权 nonce 固定后经 `testing::prepare_batch_at` 注入）、批签每步绑定的 digest 与签名。BIP-32 另对官方 Test vector 1（`src/hd.rs`）。
