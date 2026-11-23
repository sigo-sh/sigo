//! Sigla Key Vault 核心（ADR-0177 决策 2 / 3）：mobile 内置钱包唯一的密码学实现，经 UniFFI 出 Swift / Kotlin 绑定。
//!
//! 职责边界：
//! - 本 crate **无存储、无 UI**：落盘、Keychain / Keystore ACL、生物识别、原生 view 归壳（SIGLA-1479）。
//! - 壳只搬运不透明的 key blob（档位写在 blob 里）与熵；签名入口收**完整** typed data / 交易，原生自己编码哈希，
//!   没有任何收 digest 的入口。
//! - 签名前先过策略表（`policy`），表外一律拒签；单签入口（`sign_typed_data`，静默档）内部重新评估一遍。
//! - 确认档走原子批签（`batch`）：`prepare_batch` 定下整批内容与 digest，`sign_batch` 只签那一份，不收新内容。
//!
//! 秘密材料：crate 内部一律 `Zeroizing` / `ZeroizeOnDrop`；跨 FFI 的入参（`Vec<u8>`）一进来就包进 `Zeroizing`。
//! FFI 返回值（key blob、熵、恢复出的秘密）由 UniFFI 拷进外语言缓冲，那一侧的清零归壳。

uniffi::setup_scaffolding!();

mod backup_entry;
mod backup_keys;
mod batch;
mod error;
mod hd;
mod kdf;
mod key;
mod mnemonic;
mod password;
mod policy;
mod preauthorization;
mod secret;
#[cfg(test)]
mod zeroize_audit;

use std::sync::Arc;

use alloy_consensus::{SignableTransaction, TxEip1559};
use alloy_eips::eip2718::Encodable2718;
use alloy_primitives::{Address, Signature, B256};
use rand_core::{OsRng, RngCore};
use zeroize::Zeroizing;

pub use backup_entry::{
    BackupAccount, BackupEntryInfo, BackupEntryKind, BackupWalletMetadata, OpenedBackupEntry, SealedBackupEntry,
};
pub use backup_keys::{BackupPublicKeys, CreatedBackupKeys, UnlockedBackupKeys};
pub use batch::{BatchStep, PreparedBatch, PreparedStep, StepSignature, MAX_BATCH_STEPS, PREPARED_BATCH_TTL_MS};

pub use error::{KeyVaultError, MnemonicIssue, PolicyRejection};
pub use key::KeyRole;
pub use password::PasswordAssessment;
pub use policy::bot_authorization::BotAuthorizationKind;
pub use policy::cctp::CctpDepositIntent;
pub use policy::evm::EvmTransactionRequest;
pub use policy::siwe::LoginEnvironment;
pub use policy::summary::{BatchSummary, FlowEndpoint, IntentKind, RiskTier, SummaryAmount};
pub use policy::{
    PairingLoginSummary, PairingTradingGrant, PreviewField, PreviewNote, PreviewSummary, SigningPreview, SigningTier,
};
pub use preauthorization::{LoginPreauthorization, LOGIN_PREAUTHORIZATION_TTL_MS};
pub use secret::{BackupKind, BackupSecret};

use key::VaultKey;

/// 一把新 key：壳原样落盘的 blob + 它的地址（EIP-55）。
#[derive(PartialEq, Eq, uniffi::Record)]
pub struct VaultKeyMaterial {
    pub key_blob: Vec<u8>,
    pub address: String,
}

impl std::fmt::Debug for VaultKeyMaterial {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VaultKeyMaterial").field("address", &self.address).finish_non_exhaustive()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct KeyInfo {
    pub address: String,
    pub role: KeyRole,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct SignedEvmTransaction {
    /// EIP-2718 编码的已签名交易（`0x02 ‖ rlp(...)`），可直接 `eth_sendRawTransaction`。
    pub raw_transaction: Vec<u8>,
    /// 交易哈希（0x hex）。
    pub hash: String,
}

fn material(key: &VaultKey) -> VaultKeyMaterial {
    VaultKeyMaterial { key_blob: key.to_blob().to_vec(), address: key.address().to_checksum(None) }
}

fn parse_signer(address: &str, invalid: impl FnOnce(String) -> KeyVaultError) -> Result<Address, KeyVaultError> {
    address.parse().map_err(|_| invalid("invalid signer address".to_owned()))
}

fn sign_digest(key: &VaultKey, digest: &B256) -> Result<Signature, KeyVaultError> {
    let (signature, recovery_id) =
        key.signing_key().sign_prehash_recoverable(digest.as_slice()).map_err(|_| KeyVaultError::SigningFailed)?;
    Ok(Signature::from_signature_and_parity(signature, recovery_id.is_y_odd()))
}

fn sign_transaction(key: &VaultKey, tx: TxEip1559) -> Result<SignedEvmTransaction, KeyVaultError> {
    let signature = sign_digest(key, &tx.signature_hash())?;
    let signed = tx.into_signed(signature);
    Ok(SignedEvmTransaction { raw_transaction: signed.encoded_2718(), hash: signed.hash().to_string() })
}

// ───────────────────────── 助记词 ─────────────────────────

/// 生成新助记词，返回熵（壳落盘的形态）。`word_count` 只收 12 / 24。
#[uniffi::export]
pub fn generate_mnemonic_entropy(word_count: u8) -> Result<Vec<u8>, KeyVaultError> {
    Ok(mnemonic::generate_entropy(word_count)?.to_vec())
}

/// 导入：校验并规范化原生输入 view 收到的助记词，返回熵。错误只报位置不回显单词。
#[uniffi::export]
pub fn mnemonic_entropy_from_phrase(phrase: String) -> Result<Vec<u8>, KeyVaultError> {
    let phrase = Zeroizing::new(phrase);
    Ok(mnemonic::entropy_from_phrase(&phrase)?.to_vec())
}

/// 由熵还原单词（只给原生展示 / 校验 view 用）。
#[uniffi::export]
pub fn mnemonic_words(entropy: Vec<u8>) -> Result<Vec<String>, KeyVaultError> {
    let entropy = Zeroizing::new(entropy);
    mnemonic::words(&entropy)
}

// ───────────────────────── key ─────────────────────────

/// 由熵派生确认档 key `m/44'/60'/0'/0/{index}`。seed 只在本调用内存在、返回前清零。
#[uniffi::export]
pub fn derive_master_key(entropy: Vec<u8>, index: u32) -> Result<VaultKeyMaterial, KeyVaultError> {
    let entropy = Zeroizing::new(entropy);
    let seed = mnemonic::seed(&entropy)?;
    let signing_key = hd::derive_eth_account(seed.as_slice(), index)?;
    Ok(material(&VaultKey::from_signing_key(KeyRole::Master, signing_key)))
}

/// 导入裸私钥为确认档 key。
#[uniffi::export]
pub fn import_master_key(private_key: Vec<u8>) -> Result<VaultKeyMaterial, KeyVaultError> {
    let private_key = Zeroizing::new(private_key);
    Ok(material(&VaultKey::from_private_key(KeyRole::Master, &private_key)?))
}

/// 随机生成静默档 key（不派生、不备份）。
#[uniffi::export]
pub fn generate_silent_key() -> VaultKeyMaterial {
    material(&VaultKey::random(KeyRole::Silent))
}

#[uniffi::export]
pub fn key_info(key_blob: Vec<u8>) -> Result<KeyInfo, KeyVaultError> {
    let key_blob = Zeroizing::new(key_blob);
    let key = VaultKey::from_blob(&key_blob)?;
    Ok(KeyInfo { address: key.address().to_checksum(None), role: key.role() })
}

/// 导出私钥（只给原生导出 view）。静默档 key 不可导出。
#[uniffi::export]
pub fn export_private_key(key_blob: Vec<u8>) -> Result<Vec<u8>, KeyVaultError> {
    let key_blob = Zeroizing::new(key_blob);
    let key = VaultKey::from_blob(&key_blob)?;
    if key.role() != KeyRole::Master {
        return Err(KeyVaultError::ExportNotAllowed);
    }
    Ok(key.private_key_bytes().to_vec())
}

// ───────────────────────── 签名 ─────────────────────────

/// 原生时钟（Unix 毫秒）。策略里与时间相关的约束（`ApproveAgent` 到期窗口）只认它，FFI 上没有可由调用方指定时钟的入口。
fn system_now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
}

fn preview_typed_data_at(
    signer_address: &str,
    role: KeyRole,
    typed_data_json: &str,
    now_ms: u64,
) -> Result<SigningPreview, KeyVaultError> {
    let signer = parse_signer(signer_address, |msg| KeyVaultError::InvalidTypedData { msg })?;
    let approved = policy::typed_data::evaluate(
        policy::typed_data::EvaluationContext { signer, now_ms, bot: None },
        typed_data_json,
    )?;
    policy::ensure_role_allows(role, approved.preview.tier)?;
    Ok(approved.preview)
}

fn sign_typed_data_at(key_blob: Vec<u8>, typed_data_json: &str, now_ms: u64) -> Result<Vec<u8>, KeyVaultError> {
    let key_blob = Zeroizing::new(key_blob);
    let key = VaultKey::from_blob(&key_blob)?;
    let context = policy::typed_data::EvaluationContext { signer: key.address(), now_ms, bot: None };
    let approved = policy::typed_data::evaluate(context, typed_data_json)?;
    policy::ensure_role_allows(key.role(), approved.preview.tier)?;
    Ok(sign_digest(&key, &approved.digest)?.as_bytes().to_vec())
}

/// 签 EIP-712 typed data，返回 65 B `r ‖ s ‖ v`（v ∈ {27, 28}）。两壳只拿它签静默档 key（agent 代签）；
/// 确认档只走 `prepare_batch` / `sign_batch`（壳侧对确认档 key 一律拒，SIGLA-1502 / 1503）。
#[uniffi::export]
pub fn sign_typed_data(key_blob: Vec<u8>, typed_data_json: String) -> Result<Vec<u8>, KeyVaultError> {
    sign_typed_data_at(key_blob, &typed_data_json, system_now_ms())
}

/// 测试注入时钟的入口：固定向量里的 `agentName` 带死时间戳，要用向量自己的时钟评估。
/// **不经 UniFFI 导出**——Swift / Kotlin 绑定里没有它，壳与 JS 都无法指定时钟。
#[doc(hidden)]
pub mod testing {
    use std::sync::Arc;

    use alloy_primitives::B256;

    use zeroize::Zeroizing;

    use super::{
        batch, policy, BatchStep, EvmTransactionRequest, KeyRole, KeyVaultError, PreparedBatch, SignedEvmTransaction,
        SigningPreview, SigningTier, StepSignature, VaultKey,
    };

    pub fn preview_typed_data_at(
        signer_address: String,
        role: KeyRole,
        typed_data_json: String,
        now_ms: u64,
    ) -> Result<SigningPreview, KeyVaultError> {
        super::preview_typed_data_at(&signer_address, role, &typed_data_json, now_ms)
    }

    pub fn sign_typed_data_at(
        key_blob: Vec<u8>,
        typed_data_json: String,
        now_ms: u64,
    ) -> Result<Vec<u8>, KeyVaultError> {
        super::sign_typed_data_at(key_blob, &typed_data_json, now_ms)
    }

    // 单条预览 / 单签 EVM 交易：原生确认面上线后两壳都不再调用（确认档只走原子批签，SIGLA-1502 / 1503），
    // 从 FFI 撤下以收窄外语言可达面；策略矩阵与 viem 对拍仍按单条口径断言，故留作测试入口。

    pub fn preview_typed_data(
        signer_address: String,
        role: KeyRole,
        typed_data_json: String,
    ) -> Result<SigningPreview, KeyVaultError> {
        super::preview_typed_data_at(&signer_address, role, &typed_data_json, super::system_now_ms())
    }

    pub fn preview_evm_transaction(
        signer_address: String,
        role: KeyRole,
        transaction: EvmTransactionRequest,
    ) -> Result<SigningPreview, KeyVaultError> {
        super::parse_signer(&signer_address, |msg| KeyVaultError::InvalidTransaction { msg })?;
        let approved = policy::evm::evaluate(&transaction)?;
        policy::ensure_role_allows(role, approved.preview.tier)?;
        Ok(approved.preview)
    }

    pub fn sign_evm_transaction(
        key_blob: Vec<u8>,
        transaction: EvmTransactionRequest,
    ) -> Result<SignedEvmTransaction, KeyVaultError> {
        let key_blob = Zeroizing::new(key_blob);
        let key = VaultKey::from_blob(&key_blob)?;
        policy::ensure_role_allows(key.role(), SigningTier::EvmTransaction)?;
        let approved = policy::evm::evaluate(&transaction)?;
        super::sign_transaction(&key, approved.tx)
    }

    /// `validBefore − validAfter` 的上限（秒）：CCTP 意图授权窗口由原生定，测试断言用。
    pub const CCTP_AUTH_WINDOW_SECS: u64 = crate::policy::cctp::AUTH_WINDOW_SECS;

    /// 指定时钟与 CCTP 授权 nonce 的 `prepare_batch`（固定向量对拍用）。
    pub fn prepare_batch_at(
        signer_address: String,
        role: KeyRole,
        steps: Vec<BatchStep>,
        now_ms: u64,
        authorization_nonce: [u8; 32],
    ) -> Result<Arc<PreparedBatch>, KeyVaultError> {
        let nonce = B256::from(authorization_nonce);
        super::prepare_batch_with(
            &signer_address,
            role,
            steps,
            batch::PrepareContext {
                now_ms,
                authorization_nonce: &move || nonce,
                login_clock_skew_ms: crate::policy::siwe::CLOCK_SKEW_MS,
                bot_attesters: &super::production_bot_attesters,
            },
        )
    }

    /// 指定时钟与 Bot 授权 attestation 登记表的 `prepare_batch`（SIGLA-1828：生产登记表的私钥只在 Secrets Store，测试用测试 key）。
    /// `testnet_attesters` 只登记在 testnet，mainnet 登记表为空（测跨网）。
    pub fn prepare_batch_with_bot_attesters_at(
        signer_address: String,
        role: KeyRole,
        steps: Vec<BatchStep>,
        now_ms: u64,
        testnet_attesters: Vec<String>,
    ) -> Result<Arc<PreparedBatch>, KeyVaultError> {
        let attesters: Vec<alloy_primitives::Address> = testnet_attesters
            .iter()
            .map(|raw| {
                crate::policy::registry::parse_strict_address(raw)
                    .ok_or_else(|| KeyVaultError::InvalidBatch { msg: "bad attester".into() })
            })
            .collect::<Result<_, _>>()?;
        super::prepare_batch_with(
            &signer_address,
            role,
            steps,
            batch::PrepareContext {
                now_ms,
                authorization_nonce: &|| B256::ZERO,
                login_clock_skew_ms: crate::policy::siwe::CLOCK_SKEW_MS,
                bot_attesters: &move |network| {
                    if network == crate::policy::registry::Network::Testnet {
                        attesters.clone()
                    } else {
                        Vec::new()
                    }
                },
            },
        )
    }

    /// Bot 授权请求原文的 EIP-712 digest（签测试 attestation、与 viem 向量对拍）。
    pub fn bot_authorization_digest(authorization_json: &str) -> Result<[u8; 32], KeyVaultError> {
        crate::policy::bot_authorization::digest_of_json(authorization_json).map(|digest| digest.0)
    }

    /// 设备时钟容忍度取 0 的 `prepare_batch_at`：与服务端同口径判 SIWE 时效（共享样本对拍用）。
    pub fn prepare_batch_strict_clock_at(
        signer_address: String,
        role: KeyRole,
        steps: Vec<BatchStep>,
        now_ms: u64,
    ) -> Result<Arc<PreparedBatch>, KeyVaultError> {
        super::prepare_batch_with(
            &signer_address,
            role,
            steps,
            batch::PrepareContext {
                now_ms,
                authorization_nonce: &|| B256::ZERO,
                login_clock_skew_ms: 0,
                bot_attesters: &super::production_bot_attesters,
            },
        )
    }

    /// 一个构建环境的 SIWE 可信配置 `(domain, uri, chainId, open)`，与共享样本 `trustedConfigs` 对拍用。
    pub fn login_trusted_config(environment: super::LoginEnvironment) -> (&'static str, &'static str, u64, bool) {
        let config = crate::policy::siwe::trusted_config(environment);
        (config.domain, config.uri, config.chain_id, config.open)
    }

    pub const LOGIN_STATEMENT: &str = crate::policy::siwe::STATEMENT;
    pub const LOGIN_CHALLENGE_TTL_MS: u64 = crate::policy::siwe::CHALLENGE_TTL_MS;

    /// SIWE 登录时钟容忍度（毫秒），测试断言用。
    pub const LOGIN_CLOCK_SKEW_MS: u64 = crate::policy::siwe::CLOCK_SKEW_MS;

    /// 指定签发时刻的登录预授权（SIG-232）。
    pub fn issue_login_preauthorization_at(
        signer_address: String,
        now_ms: u64,
    ) -> Result<Arc<super::LoginPreauthorization>, KeyVaultError> {
        super::issue_login_preauthorization_at(&signer_address, now_ms)
    }

    /// 指定时钟凭预授权签登录（SIG-232）。
    pub fn sign_preauthorized_login_at(
        preauthorization: Arc<super::LoginPreauthorization>,
        steps: Vec<BatchStep>,
        key_blob: Vec<u8>,
        now_ms: u64,
    ) -> Result<Vec<StepSignature>, KeyVaultError> {
        super::sign_preauthorized_login_at(&preauthorization, steps, key_blob, now_ms)
    }

    pub fn sign_batch_at(
        prepared: Arc<PreparedBatch>,
        key_blob: Vec<u8>,
        now_ms: u64,
    ) -> Result<Vec<StepSignature>, KeyVaultError> {
        super::sign_batch_at(&prepared, key_blob, now_ms)
    }

    /// 指定封装时间的条目封装（入库向量要可比对的明文头；FFI 上封装时间只取原生时钟）。
    pub fn seal_backup_secret_at(
        secret: super::BackupSecret,
        encryption_public_key: Vec<u8>,
        signing_key_blob: Vec<u8>,
        sealed_at_ms: u64,
    ) -> Result<super::SealedBackupEntry, KeyVaultError> {
        let secret = super::SecretGuard(secret);
        let signing_key_blob = Zeroizing::new(signing_key_blob);
        crate::backup_entry::seal_secret(&secret.0, &encryption_public_key, &signing_key_blob, sealed_at_ms)
    }

    pub fn seal_backup_wallet_metadata_at(
        metadata: super::BackupWalletMetadata,
        encryption_public_key: Vec<u8>,
        signing_key_blob: Vec<u8>,
        sealed_at_ms: u64,
    ) -> Result<super::SealedBackupEntry, KeyVaultError> {
        let signing_key_blob = Zeroizing::new(signing_key_blob);
        crate::backup_entry::seal_wallet_metadata(&metadata, &encryption_public_key, &signing_key_blob, sealed_at_ms)
    }
}

fn prepare_batch_with(
    signer_address: &str,
    role: KeyRole,
    steps: Vec<BatchStep>,
    context: batch::PrepareContext<'_>,
) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    let signer = parse_signer(signer_address, |msg| KeyVaultError::InvalidBatch { msg })?;
    batch::prepare(signer, role, steps, context)
}

fn sign_batch_at(
    prepared: &PreparedBatch,
    key_blob: Vec<u8>,
    now_ms: u64,
) -> Result<Vec<StepSignature>, KeyVaultError> {
    let key_blob = Zeroizing::new(key_blob);
    let key = VaultKey::from_blob(&key_blob)?;
    batch::sign(prepared, &key, now_ms)
}

/// Bot 授权 attestation 的生产登记表（编译期常量，`policy::registry`）：FFI 上没有可替换它的入口。
fn production_bot_attesters(network: policy::registry::Network) -> Vec<alloy_primitives::Address> {
    network.bot_attesters().to_vec()
}

/// OS CSPRNG 取的 EIP-3009 授权 nonce（bytes32）。
fn random_authorization_nonce() -> B256 {
    let mut nonce = [0u8; 32];
    OsRng.fill_bytes(&mut nonce);
    B256::from(nonce)
}

/// 原子批签第一段：整批逐步过策略，返回不透明句柄（`steps()` 给原生确认面渲染 preview + digest）。
/// 任一步拒 ⇒ 整批拒；不碰私钥。`role` 是将要签名的那把 key 的档位，`sign_batch` 会再核一次。
#[uniffi::export]
pub fn prepare_batch(
    signer_address: String,
    role: KeyRole,
    steps: Vec<BatchStep>,
) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    prepare_batch_with(
        &signer_address,
        role,
        steps,
        batch::PrepareContext {
            now_ms: system_now_ms(),
            authorization_nonce: &random_authorization_nonce,
            login_clock_skew_ms: policy::siwe::CLOCK_SKEW_MS,
            bot_attesters: &production_bot_attesters,
        },
    )
}

/// 原子批签第二段：只签 `prepare_batch` 定下的内容，整批成功才返回（同序）。句柄一次性、5 min 内有效。
#[uniffi::export]
pub fn sign_batch(prepared: Arc<PreparedBatch>, key_blob: Vec<u8>) -> Result<Vec<StepSignature>, KeyVaultError> {
    sign_batch_at(&prepared, key_blob, system_now_ms())
}

// ───────────────────────── 建号登录预授权（SIG-232，ADR-0362） ─────────────────────────

fn issue_login_preauthorization_at(
    signer_address: &str,
    now_ms: u64,
) -> Result<Arc<LoginPreauthorization>, KeyVaultError> {
    let signer = parse_signer(signer_address, |msg| KeyVaultError::InvalidBatch { msg })?;
    Ok(preauthorization::issue(signer, now_ms))
}

fn sign_preauthorized_login_at(
    preauthorization: &LoginPreauthorization,
    steps: Vec<BatchStep>,
    key_blob: Vec<u8>,
    now_ms: u64,
) -> Result<Vec<StepSignature>, KeyVaultError> {
    let key_blob = Zeroizing::new(key_blob);
    let key = VaultKey::from_blob(&key_blob)?;
    preauthorization::sign(
        preauthorization,
        steps,
        &key,
        batch::PrepareContext {
            now_ms,
            authorization_nonce: &random_authorization_nonce,
            login_clock_skew_ms: policy::siwe::CLOCK_SKEW_MS,
            bot_attesters: &production_bot_attesters,
        },
    )
}

/// 建号确认面（意图「创建 / 添加账户并登录 Sigla」）的意图摘要：原生确认面按它查编译期文案。
#[uniffi::export]
pub fn account_creation_summary() -> PreviewSummary {
    preauthorization::account_creation_summary()
}

/// 登录预授权有效期（毫秒）：原生壳据此定暂存 context 的清理时刻（常量不经 UniFFI 导出，故包一层函数）。
#[uniffi::export]
pub fn login_preauthorization_ttl_ms() -> u64 {
    LOGIN_PREAUTHORIZATION_TTL_MS
}

/// 建号确认通过（一次 user presence）后，为刚派生 / 刚写入的那一个 master 地址签发登录预授权：仅一次、60 s、只用于 `SignIn`。
/// 由原生壳在确认面之后调用；不读私钥。
#[uniffi::export]
pub fn issue_login_preauthorization(signer_address: String) -> Result<Arc<LoginPreauthorization>, KeyVaultError> {
    issue_login_preauthorization_at(&signer_address, system_now_ms())
}

/// 凭预授权签 Sigla 登录（不再弹确认面）：批必须恰好是一步 `SiweLogin`，原文按预授权地址逐字节核对，key 必须是那把 master。
/// 任何一次调用（含被拒）都作废预授权。
#[uniffi::export]
pub fn sign_preauthorized_login(
    preauthorization: Arc<LoginPreauthorization>,
    steps: Vec<BatchStep>,
    key_blob: Vec<u8>,
) -> Result<Vec<StepSignature>, KeyVaultError> {
    sign_preauthorized_login_at(&preauthorization, steps, key_blob, system_now_ms())
}

// ───────────────────────── 备份密码 ─────────────────────────

/// 评估云备份密码（原生密码输入 view 逐键调，只回强度档与布尔给 JS）。
#[uniffi::export]
pub fn assess_backup_password(password: String) -> PasswordAssessment {
    let password = Zeroizing::new(password);
    password::assess(&password)
}

// ───────────────────────── 非对称云备份（ADR-0183） ─────────────────────────

/// 开 iCloud 开关：生成加密 / 签名两对密钥，返回密钥文件（上云）、两把公钥（壳钉本机）、签名私钥 blob（壳存 Keychain）。
/// 密码不满足策略（≥ 9 字符 + zxcvbn ≥ 3）⇒ `WeakPassword`，什么都不生成。
#[uniffi::export]
pub fn create_backup_keys(password: String) -> Result<CreatedBackupKeys, KeyVaultError> {
    let password = Zeroizing::new(password);
    backup_keys::create(&password)
}

/// 用密码解开密钥文件（验证密码 / 改密码 / 恢复都从这里进）。`pinned` = 本机钉住的公钥（恢复到新设备时无，传 `None`）。
/// 错误密码、文件被改、公钥对对不上、与钉住的不符，一律 `DecryptionFailed`。
#[uniffi::export]
pub fn unlock_backup_keys(
    key_file_json: String,
    password: String,
    pinned: Option<BackupPublicKeys>,
) -> Result<Arc<UnlockedBackupKeys>, KeyVaultError> {
    let password = Zeroizing::new(password);
    backup_keys::unlock(&key_file_json, &password, pinned.as_ref())
}

/// 静默封装一个秘密条目（新建 / 导入时秘密本就在原生侧，零交互）。只收合法长度的熵 / 私钥；`vaultId` 由秘密算出，
/// 封装时间取原生时钟。`encryption_public_key` = 钉住的加密公钥，`signing_key_blob` = Keychain 里的签名私钥 blob。
#[uniffi::export]
pub fn seal_backup_secret(
    secret: BackupSecret,
    encryption_public_key: Vec<u8>,
    signing_key_blob: Vec<u8>,
) -> Result<SealedBackupEntry, KeyVaultError> {
    let secret = SecretGuard(secret);
    let signing_key_blob = Zeroizing::new(signing_key_blob);
    backup_entry::seal_secret(&secret.0, &encryption_public_key, &signing_key_blob, system_now_ms())
}

/// 静默封装钱包元数据条目（派生 / 改名 / 隐藏 / 改账户名时重写）。名字截断、索引有界，形状不合 ⇒ `InvalidBackupMetadata`。
#[uniffi::export]
pub fn seal_backup_wallet_metadata(
    metadata: BackupWalletMetadata,
    encryption_public_key: Vec<u8>,
    signing_key_blob: Vec<u8>,
) -> Result<SealedBackupEntry, KeyVaultError> {
    let signing_key_blob = Zeroizing::new(signing_key_blob);
    backup_entry::seal_wallet_metadata(&metadata, &encryption_public_key, &signing_key_blob, system_now_ms())
}

/// 读条目明文头（恢复前数条目、壳按 `vaultId` + 种类命名文件，不需要密码）。头部不可信，打开时才被核对。
#[uniffi::export]
pub fn inspect_backup_entry(file_json: String) -> Result<BackupEntryInfo, KeyVaultError> {
    backup_entry::inspect(&file_json)
}

/// FFI 传进来的 `BackupSecret` 用完即清零（`BackupSecret` 本身要能被 UniFFI 拆解，不能自带 Drop）。
#[derive(zeroize::ZeroizeOnDrop)]
pub(crate) struct SecretGuard(pub(crate) BackupSecret);
