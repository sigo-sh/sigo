# 测试向量与策略白名单回归用例索引

## 1. 怎么跑

```bash
cd apps/mobile/modules/sigla-key-vault/rust
cargo test --locked --release        # 全部 Rust 测试（Argon2 128 MiB 在 debug 下要几十秒，CI 用 release）
cargo clippy --locked --all-targets -- -D warnings
cargo fmt --check
cargo deny --locked check advisories sources   # 安全公告 + 来源（deny.toml）
node scripts/gen-viem-vectors.mjs    # 重生成 viem 向量，预期 diff 只有 generatedBy 一行
pnpm --filter @sigla/wallet test
pnpm --filter @sigla/account test
pnpm --filter mobile test
```

CI 的 `.github/workflows/key-vault-rust.yml` 在 `apps/mobile/modules/sigla-key-vault/rust/**` 有变动时、以及每周一定时跑前四条，见 [依赖清单 §4](./dependencies.md#4-ci-闸)。

## 2. 测试向量（缝 2：Rust 核心 × viem 逐字节对拍）

| 文件 | 生成方式 | 内容 |
|---|---|---|
| `RS/fixtures/viem-vectors.json` | `node RS/scripts/gen-viem-vectors.mjs`（`generatedBy: viem 2.51.3`），用 App 自己的 viem 和 `@scure/bip39` | 3 组助记词（`test…junk`、`abandon…about`、`legal winner` 24 词），每组派生 index 0/1/2/7；8 个 EIP-712 用例（含 HL `HyperliquidSignTransaction:*` 与 `Agent`）；5 个 EIP-1559 交易。全部使用公开测试私钥（anvil #0–#2） |
| `RS/fixtures/cloud-backup-vectors.json` | 非对称云备份（ADR-0183，SIGLA-1542）。`keyFile` / `rewrappedKeyFile` / `cases` / `rejectedCases` 由测试生成（`SIGLA_REGEN_CLOUD_BACKUP_VECTORS=1 cargo test --test cloud_backup_vectors`，只在有意改格式时运行）；`deviceCases` 由 Debug 包在 iPhone 17e 模拟器上经 App 打开 iCloud 开关实际封装、原样入库（SIGLA-1549，见 fixture 的 `deviceCasesNote`） | 一份密钥文件（钉住的两把公钥）+ 改密码后的同一对私钥；5 个条目：seed 秘密（anvil `test…junk`）、导入私钥（`legal…` #0）、seed 元数据（含隐藏账户与助记词名）、导入私钥元数据、观察地址（中文名）；3 个拒绝向量：只用公钥封 + 攻击者签名的伪造条目、明文头 `vaultId` 被换、明文头 `sealedAtMs` 被改。KDF 参数为生产值 |

**格式契约**：`cloud_backup_vectors.rs::committed_backup_files_open_with_current_core` 用当前核心打开入库的密钥文件与条目（含 App 实封的 deviceCases）。任何会让既有备份打不开的依赖升级或代码修改都会在这里转红。对称信封格式与其向量（`backup-envelope-vectors.json`）已随 SIGLA-1549 删除（ADR-0183 决策 7，无存量用户）。

## 3. 用例索引

### 3.1 单元测试（`RS/src/`）

| 文件 | 用例 |
|---|---|
| `hd.rs` | `bip32_test_vector_1`（BIP-32 官方 TV1：私钥 + chain code）、`rejects_hardened_account_index` |
| `mnemonic.rs` | `generates_requested_lengths`、`phrase_roundtrip_with_messy_input`、`rejects_bad_phrases_without_echoing_words`、`seed_matches_viem_vectors` |
| `password.rs` | `length_floor_and_score_gate_are_both_required`、`length_counts_unicode_scalars_after_nfc` |
| `backup_entry.rs` | `genuinely_signed_entry_whose_secret_does_not_match_its_header_is_rejected`（签名与 AEAD 都过、秘密重算 `vaultId` 与头部不符仍拒）、`metadata_shape_is_bounded`、`watch_address_is_checksummed_and_never_zero`、`sealing_rejects_malformed_secrets_and_keys` |
| `zeroize_audit.rs` | `every_secret_bearing_type_zeroizes_on_drop`：编译期断言 `VaultKey`、k256 `SigningKey`、`ExtendedPrivateKey`、`bip39::Mnemonic`、`XChaCha20Poly1305`、`SecretGuard` 与各 `Zeroizing<…>` 都实现了 `ZeroizeOnDrop`。依赖升级时如果有 crate 把清零改成可选 feature，这条会编译失败；本票升 chacha20poly1305 0.11 时就是它拦下来的。另有 `debug_output_is_redacted` |

### 3.2 集成测试（`RS/tests/`）

| 文件 | 用例 | 守什么 |
|---|---|---|
| `viem_vectors.rs` | `bip39_bip32_derivation_matches_viem`、`eip712_hash_and_signature_match_viem_byte_for_byte`、`eip1559_encoding_and_signature_match_viem`、`cctp_deposit_intent_matches_viem`、`batch_digests_and_signatures_match_viem` | 原生与 viem 逐字节一致（含批签绑定的 digest 与 CCTP 意图组装出的整笔交易） |
| `paired_login_batch.rs` | `the_three_paired_login_shapes_are_allowed`、`a_three_step_login_batch_signs_each_payload_with_the_master_key`、`a_login_batch_rejects_any_other_shape`、`a_login_batch_rejects_hl_actions_on_another_network`、`a_login_batch_with_an_out_of_policy_agent_is_rejected_by_the_step_policy`、`device_agent_removals_sign_as_a_batch_of_their_own`、`device_agent_removals_do_not_mix_with_anything_else`、`enable_trading_batches_are_unchanged`、`an_unfunded_login_batch_is_a_pairing_login_without_trading`、`a_login_batch_with_a_device_agent_summarises_the_grant`、`batches_without_a_login_carry_no_pairing_note` | 扫码配对批签组合（SIGLA-1702，ADR-0207 §4 §6）：登录批只放行 `[siweLogin]` / `+ 设备 approveAgent` / `+ approveBuilderFee` 三种且顺序固定、HL 两步与登录环境同网；三步签名分别 ecrecover 到签名者；设备 agent 撤销只能成批单独签（≤ 4 条、名字互异、同网）；开启交易批不变；登录批首步带 `PreviewNote::PairingLogin` 摘要（签名者、设备 agent 地址 / 名字 / 到期、是否带 builder fee，未入金只有账户），其余批不带（SIGLA-1737） |
| `batch.rs` | `tampering_after_prepare_cannot_reach_the_signature`、`a_prepared_batch_signs_once_within_its_ttl_with_the_prepared_key_only`、`any_rejected_step_rejects_the_whole_batch`、`batch_size_is_one_to_four_steps`、`cctp_intent_embeds_an_authorization_recoverable_to_the_signer`、`cctp_intent_rejects_out_of_policy_inputs`、`directly_supplied_cctp_authorization_or_burn_is_rejected` | 原子批签（SIGLA-1500）：只签 prepare 定下的内容、句柄一次性 + 5 min、整批同生同死、CCTP 意图授权可 ecrecover 到签名者且窗口 ≤ 40 min |
| `native_strings.rs` | `every_allowed_action_has_a_title_and_every_field_a_label`、`shared_field_labels_are_all_used`、`every_allowed_enum_and_bool_value_has_display_text`、`pairing_login_screen_has_all_display_text`、`every_allowed_abstraction_value_is_exercised` | 原生确认面文案（SIGLA-1501）：放行动作集合 = 文案目录动作集合，每个 preview 字段与取值都有 17 个 locale 的展示文案；缺文案时原生面失败关闭 |
| `cloud_backup.rs` | `key_file_unlocks_with_its_password_and_yields_the_pinned_public_keys`、`changing_the_password_rewraps_only_the_key_file`、`weak_password_creates_nothing`、`key_file_with_foreign_public_keys_is_rejected_like_a_wrong_password`、`every_entry_kind_round_trips_through_the_unlocked_keys`、`imported_key_entry_carries_its_address_as_vault_id`、`forged_entries_sealed_with_only_the_public_key_are_rejected`、`tampered_plaintext_header_is_rejected` | 非对称云备份（SIGLA-1542）：往返、改密码只重封密钥文件、错误密码与篡改同一个 `DecryptionFailed`、伪造条目与篡改明文头被拒 |
| `cloud_backup_vectors.rs` | `committed_backup_files_open_with_current_core`、`restored_secrets_match_the_viem_vectors` | 新格式契约：入库密钥文件（含改密码后那份）打开、每个条目解出的内容逐字段等于 `expected`、拒绝向量全拒 |
| `leak_paths.rs` | `no_output_macros_in_crate_sources`、`no_logging_crates_in_dependency_manifest`、`backup_ffi_cannot_seal_or_sign_arbitrary_content` | 秘密不经 stdout / 日志外泄；备份 FFI 出口参数表钉死、Ed25519 签名只在 `backup_entry::seal` 一处（无「封 / 签任意内容」入口） |
| `policy_matrix.rs` | 见 3.3 | 策略三档 |

### 3.3 策略白名单回归（`RS/tests/policy_matrix.rs`）

每一格同时走 `preview_*` 和 `sign_*`，两边结论必须一致。

| 用例 | 放行 / 拒签样本 |
|---|---|
| `confirmed_tier_allows_every_sigla_call_shape` | 放行：`gen-viem-vectors.mjs` 用 `@nktkas/hyperliquid` `ExchangeClient` 按各 executor 实际调用形态签出的 19 条 `hl-sdk-*` 向量（用例断言 ≥ 15 条）（approveAgent、两网 approveBuilderFee、withdraw3、sendToEvmWithData、usdClassTransfer、spotSend、Core→EVM、Core 内转、staking 三件、linkStakingUser、userSetAbstraction 三档），签名与 viem 逐字节一致（SIGLA-1499） |
| `usd_send_is_no_longer_listed` | 拒（`UnknownPrimaryType`）：`UsdSend` 剪出放行表 |
| `builder_fee_is_pinned_to_sigla_builder_and_rate` | 拒（`BuilderNotAllowed` / `FieldNotAllowed`）：外来 builder、零地址；`maxFeeRate` 为 `"0.1%"` / `"0"` / `"0.050%"` / `"0.05"` / `"0.01%"` / 前置空格 |
| `builder_pin_matches_shared_kernel_builder_config` | 对拍：`include_str!` 读 `packages/shared-kernel/src/network/NetworkConfig.ts` 的 `BUILDER_CONFIG`，两网放行 |
| `approve_agent_name_is_pinned_to_sigla_mobile_with_180_day_expiry` / `agent_name_pin_matches_account_context` | 拒（`AgentNotAllowed`）：web 名、大写、无后缀、多空格、尾空格、12 / 14 位、带符号；时间越界 ±10 min + 1 ms、365 天、已过期；恰好 ±10 min 放行。对拍 `contexts/account` 的 `MOBILE_AGENT_NAME` 与 180 天 |
| `approve_agent_whitelists_device_agents_with_30_day_expiry_and_short_lived_removals` / `device_agent_pin_matches_users_context` | 电脑设备 agent `sigla-<6 位 base32 小写> valid_until`（SIGLA-1702）：30 天 ± 10 min 放行（边界恰好放行），撤销 = 原生时钟后 (0, 1 h + 10 min] 放行；拒（`AgentNotAllowed`）：越界 1 ms、180 天、到期 = 当前 / 已过期、无后缀（HL 默认 90 天）、大写、`0` / `8` 不在 base32、5 / 7 位、别的前缀、`sigla-mobile` 配 30 天或短效。对拍 `contexts/users` 的 `DEVICE_AGENT_NAME_PATTERN` 与 `COMPUTER_SESSION_TTL_MS` |
| `destinations_hit_the_hard_block_list` / `ordinary_destinations_pass_including_0x20_prefixed_users` | 拒（`DestinationBlocked`）× 7 个基准 payload：零地址、system address ×4、两网 Bridge2 / USDC / CCTP extension / MessageTransmitterV2 / forwarder / HyperEVM USDC / CoreDepositWallet、签名者本人三种大小写、格式非法 6 种；放行 `0x20` 开头的普通地址与全大写地址 |
| `send_asset_pins_sub_account_and_core_to_evm_dexes` / `send_asset_to_system_address_is_marked_own_hyperevm` | 拒：`fromSubAccount` 非空、system address 目的地非 spot→spot；放行时 preview 带 `OwnHyperEvmDestination` |
| `send_to_evm_with_data_pins_every_constant` | 拒：`token` / `addressEncoding` / `destinationChainId` / `gasLimit` / `data` / `sourceDex` 任一被改 |
| `user_set_abstraction_only_targets_the_signer` | 拒：对他人设 abstraction、越界取值 |
| `production_entry_points_use_the_system_clock` | 生产入口不吃注入时钟（测试时钟只经 `#[doc(hidden)]` 的 `testing` 模块） |
| `typed_data_preview_renders_addresses_as_checksum` | preview 里 20 字节地址一律 EIP-55（原生确认面逐字显示，SIGLA-1502） |
| `confirmed_tier_rejects_unknown_domains` | 拒：hl chainId 1、foreign dapp name、hl version 2、nonzero verifyingContract、salt present |
| `confirmed_tier_rejects_unlisted_primary_types_and_altered_schemas` | 拒：ConvertToMultiSigUser、extra field、uint64 → uint256 |
| `confirmed_tier_rejects_out_of_policy_field_values` | 拒：testnet chainId 下签 Mainnet action |
| `cctp_authorization_and_burn_are_reserved_for_the_intent` | 拒（`ReservedForIntent`）：JS 递入的 EIP-3009 授权（含任何 `USD Coin` domain 变体）、JS 递入的 `batchDepositForBurnWithAuth` 交易 |
| `silent_tier_allows_only_agent_typed_data` | 放行：agent-mainnet-a、agent-testnet-b、agent-testnet-b-2；拒：source c、Exchange chainId 1338、primaryType Order |
| `keys_never_cross_tiers` | 拒：master key 签 Agent、silent key 签 ApproveAgent、silent key 签 EVM 交易 |
| `evm_tier_allows_each_whitelisted_route` | 放行：legacy-bridge-deposit-arbitrum-one、hyperevm-usdc-approve-core-deposit-testnet、hyperevm-core-deposit-mainnet、hyperevm-native-hype-to-core-testnet |
| `evm_tier_rejects_unknown_chain_target_and_selector` | 拒：chainId 1、Arbitrum 上的未知合约、USDC transfer 给非 bridge 地址、USDC transferFrom、带 value 的 USDC 调用、截断的 calldata、带 calldata 的 HYPE system address、ERC-20 transfer 到 system address |
| `evm_tier_rejects_unbounded_or_misdirected_approvals` | 拒：无限 approve、approve 2^64、approve 0、给陌生地址的无限 approve、给陌生地址的精确 approve、未知 token 上的无限 approve |
| `evm_tier_bounds_gas_and_shows_it_on_the_confirmation_face` | 拒：gasLimit 0、gasLimit 1_000_001；校验 maxGasCost 字段 |

### 3.4 TypeScript（缝 1：AuthSession / wallet 命令 + fake KeyVault）

| 文件 | 守什么 |
|---|---|
| `contexts/wallet/src/application/localWalletCommands.test.ts` | 创建、导入、派生、删除（前置备份检查）、导出、拒签原因 |
| `contexts/wallet/src/application/cloudBackupCommands.test.ts` | 封装、恢复、对账；用全新的 fake 金库模拟卸载重装 |
| `contexts/wallet/src/domain/localWallet.test.ts` | 备份状态机、`isBackedUp`、派生索引 |
| `contexts/wallet/src/domain/backupMetadata.test.ts` | 元数据编码、`cloudBackupMissing` |
| `contexts/wallet/src/testing/fakeKeyVault.test.ts` | fake 金库契约：真签名、档位记录、跨档拒签、句柄一次性 |
| `contexts/account/src/application/AuthSession.masterConfirmation.test.ts` | 四种可签来源的 master 确认门；本地钱包 Enable Trading 确认前预构建整批、`confirmAndSign` 恰好一次且不亮 JS 确认面；agent 撞号 ⇒ 整批作废、第二次用新地址；策略拒签 ⇒ `SigningPolicyRejectedError`；agent 到期前 7 天翻 NeedsApproval |
| `contexts/account/src/application/master-signing/masterActionGate.batch.test.ts` | Privy / 外部钱包腿：一面确认、一次 presence；计划外 / 超时 / 作废时回到逐签。本地钱包：「门对它直通…每签一次 confirmAndSign」 |
| `contexts/account/src/application/AuthSession.linkedDesktop.test.ts` | 扫码关联：连签 → 轮询 → 改挂 → Ready；无 master 时不签任何东西 |
| `contexts/account/src/infrastructure/key-vault/vaultAgentKeyCustody.test.ts` | 静默档作为 agent 托管 |
| `contexts/account/src/infrastructure/key-vault/vaultSessionWallet.test.ts` | 静默档 agent 句柄：只签不发 |
| `contexts/account/src/infrastructure/key-vault/vaultMasterWallet.test.ts` | 本地钱包 master：typed data / 完整交易（确认前读好 nonce / gas / fee）/ CCTP 意图各一次 `confirmAndSign`；取消 ⇒ 4001；策略拒签不归 userRejected；广播失败不自动重签（SIGLA-1504） |
| `contexts/funds/src/infrastructure/deposit/DepositExecutor.test.ts` | CCTP + 本地钱包只调 `sendCctpDeposit`，provider 上零 `eth_signTypedData_v4` / `eth_sendTransaction`；Legacy 仍单笔 tx |
| `apps/mobile/modules/sigla-key-vault/scripts/confirmation-surface.test.mjs` | 两端 `confirmAndSign` 入参面：JS 入口只收地址与整批步骤、步骤 Record 只有 payload 字段、确认面内容只由 Rust preview / 原生文案 / 原生 agent 判定构造；Android 防截屏 / 防覆盖在 Activity 上；两端无签名会话残留（SIGLA-1502 / 1503） |
| `apps/mobile/modules/sigla-key-vault/scripts/gen-native-strings.test.mjs` | 文案源头目录 = registry locale 集合、坏目录被拒、生成物只有不可变成员、JS 运行时不引用源头或生成物（SIGLA-1501） |
| `apps/mobile/modules/sigla-key-vault/src/keyVaultError.test.ts` | 原生错误码映射 |

### 3.5 依赖登记闸

`scripts/native-dependency-admissions.mjs --self-test` 包含 21 个红绿用例：未登记 crate（含 target 专属依赖）、版本漂移、表随依赖烂掉、在构建清单里仍是 reserved、缺判据举证、重复登记、gradle 各种写法、podspec 新依赖、build-tool 多处钉版本与词边界、JSONC 解析边界等。
