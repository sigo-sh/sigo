//! 非对称云备份的**条目文件**（ADR-0183 决策 2 / 4 / 6）：iCloud / Drive 上按条目分文件，iCloud last-writer-wins 下互不覆盖。
//!
//! - 一个本地钱包两个条目：**秘密**（seed 熵或导入私钥，种类 `seed` / `importedKey`，封装后不再改写）+ **钱包元数据**
//!   （`walletMetadata`：派生索引、账户名、隐藏状态、助记词名）。
//! - 条目 = HPKE（RFC 9180 base mode，DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20-Poly1305）封给钉住的加密公钥，
//!   再由 Ed25519 签名私钥对「明文头 ‖ enc ‖ 密文」签名。明文头 = `vaultId` / 种类 / 封装时间（另加格式、版本、套件名），
//!   同时作 HPKE 的 AAD；封装时间由原生时钟定，FFI 不收。
//! - **封装入口只收限定形状**：秘密只收合法长度的熵 / secp256k1 私钥（`vaultId` 由秘密算出，调用方给不了）；元数据
//!   是有界的结构化记录（地址可解析、名字截断、索引有界）。FFI 上没有「封 / 签任意字节」的入口，签名私钥也不出本模块签别的东西。
//! - **打开**：先用密钥文件里的签名公钥验签（`verify_strict`），再 HPKE 解封，再核对明文与头部（秘密重算 `vaultId`、
//!   元数据里的 `vaultId` 与头部一致）。任何一步不过 ⇒ `DecryptionFailed`，不区分原因。
//!   只握有加密公钥的人能封出合法密文，但签不出合法签名 ⇒ 伪造条目被拒；拿到本机签名私钥的攻击者能伪造（ADR-0183 接受的残余风险）。
//! - 已知且接受：同一 `vaultId` 的旧元数据条目被回放（名字 / 隐藏状态回滚，不涉秘密）；壳按封装时间取最新的那份。

use alloy_primitives::Address;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use hpke::aead::ChaCha20Poly1305;
use hpke::kdf::HkdfSha256;
use hpke::kem::X25519HkdfSha256;
use hpke::{Deserializable, OpModeR, OpModeS, Serializable};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::backup_keys::{encryption_public_key_from_bytes, signing_key_from_blob, BackupKeyPair};
use crate::error::KeyVaultError;
use crate::hd;
use crate::key::{KeyRole, VaultKey, PRIVATE_KEY_LEN};
use crate::mnemonic;
use crate::secret::{BackupKind, BackupSecret};

const FORMAT: &str = "sigla-backup-entry";
const FORMAT_VERSION: u32 = 1;
const SUITE: &str = "DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305";
/// HPKE `info`：把密钥派生绑到本格式本版本，别的协议拿同一把公钥封的东西在这里解不开。
const HPKE_INFO: &[u8] = b"sigla-backup-entry/v1";
/// 签名域分隔：同一把 Ed25519 key 签的东西不可能被当成别的格式的签名。
const SIGNATURE_DST: &[u8] = b"sigla-backup-entry-signature/v1\0";
const METADATA_VERSION: u32 = 1;

/// 一粒助记词最多派生几个账户（含隐藏，与 `@sigla/wallet` 的 `LOCAL_WALLET_ACCOUNT_LIMIT` 同值）。
pub const MAX_WALLET_ACCOUNTS: usize = 10;
/// 账户名 / 助记词名上限（字符数，与 `@sigla/account` 的 `SAVED_ACCOUNT_NICKNAME_MAX_LENGTH`、`@sigla/wallet` 的
/// `WALLET_NAME_MAX_LENGTH` 同值）。
pub const BACKUP_NAME_MAX_LENGTH: usize = 24;
/// BIP-32 非硬化索引上界：派生路径 `m/44'/60'/0'/0/{index}` 的末段不带硬化位。
pub(crate) const MAX_DERIVATION_INDEX: u32 = (1 << 31) - 1;

/// 条目种类（明文头）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum BackupEntryKind {
    Seed,
    ImportedKey,
    WalletMetadata,
}

/// 明文头：不需要密码即可读出（恢复前显示条目数、壳按 `vault_id` + 种类命名文件）。头部不可信，打开时由签名与密文核对。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BackupEntryInfo {
    /// EIP-55 地址：本地钱包 = seed index-0 地址 / 导入私钥地址。
    pub vault_id: String,
    pub kind: BackupEntryKind,
    pub sealed_at_ms: u64,
}

#[derive(Debug, PartialEq, Eq, uniffi::Record)]
pub struct SealedBackupEntry {
    pub info: BackupEntryInfo,
    /// 整个文件内容（UTF-8 JSON），壳原样写进云端。
    pub file_json: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupAccount {
    /// 派生索引（导入私钥恒为 0）。
    pub index: u32,
    /// 账户名；`None` = 用默认名。
    pub name: Option<String>,
    /// 隐藏（只有 seed 派生账户可隐藏）。
    pub hidden: bool,
}

/// 钱包元数据（非秘密，但同样封装 + 签名）。账户名与隐藏状态归 account 的已保存账户，由调用方带入、恢复时交还。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupWalletMetadata {
    /// 所属本地钱包的 `vaultId`（EIP-55）。
    pub vault_id: String,
    pub kind: BackupKind,
    /// 助记词名（只有 seed 有）。
    pub wallet_name: Option<String>,
    /// 按索引升序，1–10 个、索引不重复；导入私钥恰为 `[{ index: 0, hidden: false }]`。
    pub accounts: Vec<BackupAccount>,
}

/// 打开后的条目。
#[derive(Debug, PartialEq, Eq, uniffi::Enum)]
pub enum OpenedBackupEntry {
    Secret { info: BackupEntryInfo, secret: BackupSecret },
    WalletMetadata { info: BackupEntryInfo, metadata: BackupWalletMetadata },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HpkeHeader {
    suite: String,
    enc: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EntryFile {
    format: String,
    version: u32,
    vault_id: String,
    kind: BackupEntryKind,
    sealed_at_ms: u64,
    hpke: HpkeHeader,
    ciphertext: String,
    signature: String,
}

/// AAD = 明文头的规范 JSON（字段顺序由结构体定义固定，封与开两侧逐字节相同）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HeaderView<'a> {
    format: &'a str,
    version: u32,
    vault_id: &'a str,
    kind: BackupEntryKind,
    sealed_at_ms: u64,
    suite: &'a str,
}

fn header_bytes(vault_id: &str, kind: BackupEntryKind, sealed_at_ms: u64) -> Result<Vec<u8>, KeyVaultError> {
    serde_json::to_vec(&HeaderView {
        format: FORMAT,
        version: FORMAT_VERSION,
        vault_id,
        kind,
        sealed_at_ms,
        suite: SUITE,
    })
    .map_err(|_| KeyVaultError::MalformedEnvelope)
}

/// 被签名的消息 = DST ‖ 各段（u32 大端长度前缀）明文头、enc、密文。长度前缀让段与段之间无歧义。
fn signed_message(header: &[u8], enc: &[u8], ciphertext: &[u8]) -> Vec<u8> {
    let mut message = Vec::with_capacity(SIGNATURE_DST.len() + 12 + header.len() + enc.len() + ciphertext.len());
    message.extend_from_slice(SIGNATURE_DST);
    for part in [header, enc, ciphertext] {
        // 三段都远小于 4 GiB（条目是几十到几百字节）；真溢出时截断长度只会让验签失败
        message.extend_from_slice(&u32::try_from(part.len()).unwrap_or(u32::MAX).to_be_bytes());
        message.extend_from_slice(part);
    }
    message
}

// ───────────────────────── 规整与校验（封装与打开共用） ─────────────────────────

/// 名字规整：去控制字符、首尾空白，按字符截断，空串 = 无名。
fn normalize_name(name: Option<&str>) -> Option<String> {
    let cleaned: String = name?.chars().filter(|c| !c.is_control()).collect();
    let truncated: String = cleaned.trim().chars().take(BACKUP_NAME_MAX_LENGTH).collect();
    let trimmed = truncated.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn checksum_address(address: &str) -> Option<String> {
    address.trim().parse::<Address>().ok().map(|address| address.to_checksum(None))
}

fn normalize_metadata(metadata: &BackupWalletMetadata) -> Result<BackupWalletMetadata, KeyVaultError> {
    let vault_id = checksum_address(&metadata.vault_id).ok_or(KeyVaultError::InvalidBackupMetadata)?;
    let mut accounts: Vec<BackupAccount> = metadata
        .accounts
        .iter()
        .map(|account| BackupAccount {
            index: account.index,
            name: normalize_name(account.name.as_deref()),
            hidden: account.hidden,
        })
        .collect();
    accounts.sort_unstable_by_key(|account| account.index);
    if accounts.is_empty()
        || accounts.len() > MAX_WALLET_ACCOUNTS
        || accounts.windows(2).any(|pair| pair[0].index == pair[1].index)
        || accounts.iter().any(|account| account.index > MAX_DERIVATION_INDEX)
    {
        return Err(KeyVaultError::InvalidBackupMetadata);
    }
    let wallet_name = match metadata.kind {
        BackupKind::Seed => normalize_name(metadata.wallet_name.as_deref()),
        // 导入私钥只有一个账户、不可隐藏、没有助记词名
        BackupKind::ImportedKey => {
            let single = matches!(accounts.as_slice(), [BackupAccount { index: 0, hidden: false, .. }]);
            if !single || metadata.wallet_name.is_some() {
                return Err(KeyVaultError::InvalidBackupMetadata);
            }
            None
        }
    };
    Ok(BackupWalletMetadata { vault_id, kind: metadata.kind, wallet_name, accounts })
}

/// 秘密 → (种类, `vaultId`, 秘密字节)。不合法长度的熵 / 私钥在这里被拒。
fn secret_identity(secret: &BackupSecret) -> Result<(BackupEntryKind, String, &[u8]), KeyVaultError> {
    match secret {
        BackupSecret::Seed { entropy } => {
            if !mnemonic::is_valid_entropy_len(entropy.len()) {
                return Err(KeyVaultError::InvalidEntropy);
            }
            let seed = mnemonic::seed(entropy)?;
            let key = VaultKey::from_signing_key(KeyRole::Master, hd::derive_eth_account(seed.as_slice(), 0)?);
            Ok((BackupEntryKind::Seed, key.address().to_checksum(None), entropy))
        }
        BackupSecret::ImportedKey { private_key } => {
            if private_key.len() != PRIVATE_KEY_LEN {
                return Err(KeyVaultError::InvalidPrivateKey);
            }
            let key = VaultKey::from_private_key(KeyRole::Master, private_key)?;
            Ok((BackupEntryKind::ImportedKey, key.address().to_checksum(None), private_key))
        }
    }
}

// ───────────────────────── 封装 ─────────────────────────

/// 封装一个已规整好的条目。`vault_id` / `kind` 只能由本模块从限定形状的输入算出，FFI 不可直达。
fn seal(
    vault_id: String,
    kind: BackupEntryKind,
    plaintext: &[u8],
    encryption_public_key: &[u8],
    signing_key: &SigningKey,
    sealed_at_ms: u64,
) -> Result<SealedBackupEntry, KeyVaultError> {
    let recipient = encryption_public_key_from_bytes(encryption_public_key)?;
    let header = header_bytes(&vault_id, kind, sealed_at_ms)?;
    let (encapped, ciphertext) = hpke::single_shot_seal::<ChaCha20Poly1305, HkdfSha256, X25519HkdfSha256>(
        &OpModeS::Base,
        &recipient,
        HPKE_INFO,
        plaintext,
        &header,
    )
    .map_err(|_| KeyVaultError::MalformedEnvelope)?;
    let enc = encapped.to_bytes();
    let signature = signing_key.sign(&signed_message(&header, &enc, &ciphertext));
    let file = EntryFile {
        format: FORMAT.to_owned(),
        version: FORMAT_VERSION,
        vault_id: vault_id.clone(),
        kind,
        sealed_at_ms,
        hpke: HpkeHeader { suite: SUITE.to_owned(), enc: BASE64.encode(enc) },
        ciphertext: BASE64.encode(ciphertext),
        signature: BASE64.encode(signature.to_bytes()),
    };
    let file_json = serde_json::to_string(&file).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    Ok(SealedBackupEntry { info: BackupEntryInfo { vault_id, kind, sealed_at_ms }, file_json })
}

pub fn seal_secret(
    secret: &BackupSecret,
    encryption_public_key: &[u8],
    signing_key_blob: &[u8],
    sealed_at_ms: u64,
) -> Result<SealedBackupEntry, KeyVaultError> {
    let signing_key = signing_key_from_blob(signing_key_blob)?;
    let (kind, vault_id, bytes) = secret_identity(secret)?;
    seal(vault_id, kind, bytes, encryption_public_key, &signing_key, sealed_at_ms)
}

pub fn seal_wallet_metadata(
    metadata: &BackupWalletMetadata,
    encryption_public_key: &[u8],
    signing_key_blob: &[u8],
    sealed_at_ms: u64,
) -> Result<SealedBackupEntry, KeyVaultError> {
    let signing_key = signing_key_from_blob(signing_key_blob)?;
    let metadata = normalize_metadata(metadata)?;
    let plaintext = serde_json::to_vec(&MetadataPlaintext { v: METADATA_VERSION, metadata: metadata.clone() })
        .map_err(|_| KeyVaultError::InvalidBackupMetadata)?;
    seal(
        metadata.vault_id,
        BackupEntryKind::WalletMetadata,
        &plaintext,
        encryption_public_key,
        &signing_key,
        sealed_at_ms,
    )
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct MetadataPlaintext {
    v: u32,
    metadata: BackupWalletMetadata,
}

// ───────────────────────── 读头 / 打开 ─────────────────────────

fn parse(file_json: &str) -> Result<EntryFile, KeyVaultError> {
    let file: EntryFile = serde_json::from_str(file_json).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    let unsupported = |msg: &str| Err(KeyVaultError::UnsupportedEnvelope { msg: msg.to_owned() });
    if file.format != FORMAT {
        return unsupported("entry format");
    }
    if file.version != FORMAT_VERSION {
        return unsupported("entry version");
    }
    if file.hpke.suite != SUITE {
        return unsupported("hpke suite");
    }
    Ok(file)
}

pub fn inspect(file_json: &str) -> Result<BackupEntryInfo, KeyVaultError> {
    let file = parse(file_json)?;
    Ok(BackupEntryInfo { vault_id: file.vault_id, kind: file.kind, sealed_at_ms: file.sealed_at_ms })
}

fn verify(file: &EntryFile, header: &[u8], verifying_key: &VerifyingKey) -> Result<(Vec<u8>, Vec<u8>), KeyVaultError> {
    let decode = |b64: &str| BASE64.decode(b64).map_err(|_| KeyVaultError::DecryptionFailed);
    let enc = decode(&file.hpke.enc)?;
    let ciphertext = decode(&file.ciphertext)?;
    let signature_bytes: [u8; 64] = decode(&file.signature)?.try_into().map_err(|_| KeyVaultError::DecryptionFailed)?;
    verifying_key
        .verify_strict(&signed_message(header, &enc, &ciphertext), &Signature::from_bytes(&signature_bytes))
        .map_err(|_| KeyVaultError::DecryptionFailed)?;
    Ok((enc, ciphertext))
}

/// 打开一个条目：验签 → 解封 → 核对明文与头部。签名或密文或头部任何一处不对 ⇒ `DecryptionFailed`。
pub(crate) fn open(file_json: &str, keys: &BackupKeyPair) -> Result<OpenedBackupEntry, KeyVaultError> {
    let file = parse(file_json)?;
    let header = header_bytes(&file.vault_id, file.kind, file.sealed_at_ms)?;
    let (enc, ciphertext) = verify(&file, &header, &keys.verifying_key())?;
    let encapped =
        <X25519HkdfSha256 as hpke::Kem>::EncappedKey::from_bytes(&enc).map_err(|_| KeyVaultError::DecryptionFailed)?;
    let plaintext = Zeroizing::new(
        hpke::single_shot_open::<ChaCha20Poly1305, HkdfSha256, X25519HkdfSha256>(
            &OpModeR::Base,
            keys.encryption_private_key(),
            &encapped,
            HPKE_INFO,
            &ciphertext,
            &header,
        )
        .map_err(|_| KeyVaultError::DecryptionFailed)?,
    );
    let info = BackupEntryInfo { vault_id: file.vault_id, kind: file.kind, sealed_at_ms: file.sealed_at_ms };
    match info.kind {
        BackupEntryKind::Seed | BackupEntryKind::ImportedKey => open_secret(info, &plaintext),
        BackupEntryKind::WalletMetadata => {
            let MetadataPlaintext { v, metadata } =
                serde_json::from_slice(&plaintext).map_err(|_| KeyVaultError::DecryptionFailed)?;
            // 过了签名与 AEAD 的明文仍按封装时的规则复核：形状不对 / 与头部不符 = 不是本格式封的
            match normalize_metadata(&metadata) {
                Ok(normalized)
                    if v == METADATA_VERSION && normalized == metadata && metadata.vault_id == info.vault_id =>
                {
                    Ok(OpenedBackupEntry::WalletMetadata { info, metadata })
                }
                _ => Err(KeyVaultError::DecryptionFailed),
            }
        }
    }
}

/// 秘密条目：由解出的秘密重算 `vaultId`，与头部不符（被换头 / 种类被改）⇒ `DecryptionFailed`，并清零已解出的秘密。
fn open_secret(info: BackupEntryInfo, plaintext: &[u8]) -> Result<OpenedBackupEntry, KeyVaultError> {
    let mut secret = match info.kind {
        BackupEntryKind::Seed => BackupSecret::Seed { entropy: plaintext.to_vec() },
        _ => BackupSecret::ImportedKey { private_key: plaintext.to_vec() },
    };
    let matches_header =
        secret_identity(&secret).is_ok_and(|(kind, vault_id, _)| kind == info.kind && vault_id == info.vault_id);
    if matches_header {
        return Ok(OpenedBackupEntry::Secret { info, secret });
    }
    secret.zeroize();
    Err(KeyVaultError::DecryptionFailed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backup_keys::{create, unlock};

    const PASSWORD: &str = "violet-harbor-71-quietly";
    /// BIP-39「abandon × 11 + about」的熵与 index-0 地址（viem 向量同值）。
    const ZERO_ENTROPY_ADDRESS: &str = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";
    const OTHER_ADDRESS: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

    fn seed() -> BackupSecret {
        BackupSecret::Seed { entropy: vec![0u8; 16] }
    }

    fn metadata(kind: BackupKind, accounts: Vec<BackupAccount>) -> BackupWalletMetadata {
        BackupWalletMetadata { vault_id: ZERO_ENTROPY_ADDRESS.to_owned(), kind, wallet_name: None, accounts }
    }

    fn account(index: u32) -> BackupAccount {
        BackupAccount { index, name: None, hidden: false }
    }

    #[test]
    fn genuinely_signed_entry_whose_secret_does_not_match_its_header_is_rejected() {
        // 持有签名私钥的一方（= 本机代码路径的 bug，或 ADR-0183 接受的残余风险里的攻击者）把秘密封在别的 vaultId 下：
        // 签名与 AEAD 都过，但秘密重算的 vaultId 对不上头部 ⇒ 不会把秘密导进别的钱包名下
        let created = create(PASSWORD).unwrap();
        let signing = signing_key_from_blob(&created.signing_key_blob).unwrap();
        let encryption = &created.public_keys.encryption_public_key;
        let unlocked = unlock(&created.key_file_json, PASSWORD, None).unwrap();

        let BackupSecret::Seed { entropy } = seed() else { unreachable!() };
        let wrong_vault =
            seal(OTHER_ADDRESS.to_owned(), BackupEntryKind::Seed, &entropy, encryption, &signing, 1).unwrap();
        assert!(matches!(open(&wrong_vault.file_json, &unlocked.keys), Err(KeyVaultError::DecryptionFailed)));
        // 种类与秘密形状不配（seed 熵当导入私钥封）
        let wrong_kind =
            seal(ZERO_ENTROPY_ADDRESS.to_owned(), BackupEntryKind::ImportedKey, &entropy, encryption, &signing, 1)
                .unwrap();
        assert!(matches!(open(&wrong_kind.file_json, &unlocked.keys), Err(KeyVaultError::DecryptionFailed)));
        // 元数据明文里的 vaultId 与头部不符
        let plaintext = serde_json::to_vec(&MetadataPlaintext {
            v: METADATA_VERSION,
            metadata: metadata(BackupKind::Seed, vec![account(0)]),
        })
        .unwrap();
        let swapped =
            seal(OTHER_ADDRESS.to_owned(), BackupEntryKind::WalletMetadata, &plaintext, encryption, &signing, 1)
                .unwrap();
        assert!(matches!(open(&swapped.file_json, &unlocked.keys), Err(KeyVaultError::DecryptionFailed)));
        // 对照：同一条路径、头部正确的那份打得开
        let genuine =
            seal(ZERO_ENTROPY_ADDRESS.to_owned(), BackupEntryKind::Seed, &entropy, encryption, &signing, 1).unwrap();
        assert!(matches!(open(&genuine.file_json, &unlocked.keys), Ok(OpenedBackupEntry::Secret { .. })));
    }

    #[test]
    fn metadata_shape_is_bounded() {
        let ok = normalize_metadata(&BackupWalletMetadata {
            vault_id: ZERO_ENTROPY_ADDRESS.to_lowercase(),
            kind: BackupKind::Seed,
            wallet_name: Some("  Recovery\nphrase 2  ".to_owned()),
            accounts: vec![account(4), BackupAccount { index: 0, name: Some("x".repeat(40)), hidden: true }],
        })
        .unwrap();
        assert_eq!(ok.vault_id, ZERO_ENTROPY_ADDRESS);
        assert_eq!(ok.wallet_name.as_deref(), Some("Recoveryphrase 2"));
        assert_eq!(ok.accounts.iter().map(|a| a.index).collect::<Vec<_>>(), vec![0, 4]);
        assert_eq!(ok.accounts[0].name.as_ref().unwrap().chars().count(), BACKUP_NAME_MAX_LENGTH);

        let imported = |accounts, wallet_name: Option<&str>| {
            normalize_metadata(&BackupWalletMetadata {
                wallet_name: wallet_name.map(str::to_owned),
                ..metadata(BackupKind::ImportedKey, accounts)
            })
        };
        assert!(imported(vec![account(0)], None).is_ok());
        for bad in [
            metadata(BackupKind::Seed, vec![]),
            metadata(BackupKind::Seed, (0..11).map(account).collect()),
            metadata(BackupKind::Seed, vec![account(1), account(1)]),
            metadata(BackupKind::Seed, vec![account(1 << 31)]),
            BackupWalletMetadata {
                vault_id: "not an address".to_owned(),
                ..metadata(BackupKind::Seed, vec![account(0)])
            },
        ] {
            assert!(matches!(normalize_metadata(&bad), Err(KeyVaultError::InvalidBackupMetadata)), "{bad:?}");
        }
        for bad in [
            imported(vec![account(1)], None),
            imported(vec![account(0), account(1)], None),
            imported(vec![BackupAccount { hidden: true, ..account(0) }], None),
            imported(vec![account(0)], Some("Recovery phrase 1")),
        ] {
            assert!(matches!(bad, Err(KeyVaultError::InvalidBackupMetadata)));
        }
    }

    #[test]
    fn sealing_rejects_malformed_secrets_and_keys() {
        let created = create(PASSWORD).unwrap();
        let encryption = &created.public_keys.encryption_public_key;
        let blob = &created.signing_key_blob;
        assert!(matches!(
            seal_secret(&BackupSecret::Seed { entropy: vec![1; 15] }, encryption, blob, 1),
            Err(KeyVaultError::InvalidEntropy)
        ));
        assert!(matches!(
            seal_secret(&BackupSecret::ImportedKey { private_key: vec![1; 31] }, encryption, blob, 1),
            Err(KeyVaultError::InvalidPrivateKey)
        ));
        assert!(matches!(seal_secret(&seed(), &[1; 31], blob, 1), Err(KeyVaultError::InvalidKeyBlob)));
        // 金库 key blob（`BKV`）不能当备份签名 key 用
        let vault_blob = crate::import_master_key(vec![7; 32]).unwrap().key_blob;
        assert!(matches!(seal_secret(&seed(), encryption, &vault_blob, 1), Err(KeyVaultError::InvalidKeyBlob)));
    }
}
