//! 非对称云备份的两对密钥与**密钥文件**（ADR-0183 决策 2 / 5）。
//!
//! - **加密密钥对**：X25519（HPKE RFC 9180 的 DHKEM(X25519, HKDF-SHA256)）。本机只钉公钥，条目一律封给它；
//!   私钥只存在于密钥文件里，恢复 / 验证 / 改密码时由密码临时解开。
//! - **签名密钥对**：Ed25519。私钥由壳存本机 Keychain（`ThisDeviceOnly`、无 user presence），供静默封装时给条目签名；
//!   恢复时验签认的是密钥文件里的签名公钥。
//! - **密钥文件** = 两把私钥经 Argon2id(密码)（参数与对称信封同一份，`kdf.rs`）+ XChaCha20-Poly1305 封装；两把公钥写在
//!   明文头里，头部（除密文外全部字段）进 AAD。打开后由私钥重算公钥、与头部比对；调用方给了钉住的公钥再比一次。
//!   错误密码、密文 / 头部被改、公钥对对不上、与钉住的不符，一律 `DecryptionFailed`（无 oracle）。
//! - 改密码 = 用新密码重封同两把私钥（`UnlockedBackupKeys::rewrap_key_file`），公钥不变 ⇒ 已上传的条目原样可开。
//!
//! 解开的私钥只活在 `UnlockedBackupKeys` 里（Rust 侧对象，外语言只拿句柄），不经任何返回值出 FFI；唯一例外是
//! 签名私钥的 blob（`signing_key_blob`）——新设备恢复后壳要把它存进本机 Keychain。

use std::sync::Arc;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use ed25519_dalek::{SigningKey, VerifyingKey};
use hpke::kem::X25519HkdfSha256;
use hpke::{Deserializable, Kem as _, Serializable};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::backup_entry::OpenedBackupEntry;
use crate::error::KeyVaultError;
use crate::kdf::{derive_key, KdfCost, ARGON2_VERSION, CURRENT_KDF, KDF_NAME, SALT_LEN};
use crate::password::{assess_normalized, normalize as normalize_password};

const FORMAT: &str = "sigla-backup-keys";
const FORMAT_VERSION: u32 = 1;
const CIPHER_NAME: &str = "xchacha20poly1305";
const NONCE_LEN: usize = 24;
/// X25519 私钥 / 公钥、Ed25519 私钥种子 / 公钥都是 32 B。
const CURVE_KEY_LEN: usize = 32;

const SIGNING_BLOB_MAGIC: &[u8; 3] = b"BBS";
const SIGNING_BLOB_VERSION: u8 = 1;
const SIGNING_BLOB_LEN: usize = SIGNING_BLOB_MAGIC.len() + 1 + CURVE_KEY_LEN;

pub(crate) type EncryptionPrivateKey = <X25519HkdfSha256 as hpke::Kem>::PrivateKey;
pub(crate) type EncryptionPublicKey = <X25519HkdfSha256 as hpke::Kem>::PublicKey;

/// 本机钉住的两把公钥（原生存储，JS 不可写）。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BackupPublicKeys {
    /// X25519 公钥（32 B）：条目一律 HPKE 封给它。
    pub encryption_public_key: Vec<u8>,
    /// Ed25519 公钥（32 B）：恢复时用它验条目签名。
    pub signing_public_key: Vec<u8>,
}

/// 开开关时生成的一套备份密钥：密钥文件上云、公钥钉本机、签名私钥 blob 存本机 Keychain。
#[derive(PartialEq, Eq, uniffi::Record)]
pub struct CreatedBackupKeys {
    pub key_file_json: String,
    pub public_keys: BackupPublicKeys,
    pub signing_key_blob: Vec<u8>,
}

impl std::fmt::Debug for CreatedBackupKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreatedBackupKeys").field("public_keys", &self.public_keys).finish_non_exhaustive()
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PublicKeysHeader {
    encryption: String,
    signing: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KdfHeader {
    name: String,
    version: u32,
    iterations: u32,
    memory_kib: u32,
    parallelism: u32,
    salt: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CipherHeader {
    name: String,
    nonce: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KeyFile {
    format: String,
    version: u32,
    public_keys: PublicKeysHeader,
    kdf: KdfHeader,
    cipher: CipherHeader,
    ciphertext: String,
}

/// AAD = 密钥文件去掉密文的规范 JSON（字段顺序由结构体定义固定）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AadView<'a> {
    format: &'a str,
    version: u32,
    public_keys: &'a PublicKeysHeader,
    kdf: &'a KdfHeader,
    cipher: &'a CipherHeader,
}

impl KeyFile {
    fn aad(&self) -> Result<Vec<u8>, KeyVaultError> {
        serde_json::to_vec(&AadView {
            format: &self.format,
            version: self.version,
            public_keys: &self.public_keys,
            kdf: &self.kdf,
            cipher: &self.cipher,
        })
        .map_err(|_| KeyVaultError::MalformedEnvelope)
    }

    fn cost(&self) -> KdfCost {
        KdfCost { iterations: self.kdf.iterations, memory_kib: self.kdf.memory_kib, parallelism: self.kdf.parallelism }
    }
}

/// 一套备份私钥。两个字段都在 drop 时清零（hpke 的 X25519 私钥包 `x25519_dalek::StaticSecret`，开了 `zeroize`）。
pub(crate) struct BackupKeyPair {
    encryption: EncryptionPrivateKey,
    signing: SigningKey,
}

impl BackupKeyPair {
    fn generate() -> Self {
        let (encryption, _) = X25519HkdfSha256::gen_keypair();
        let mut seed = Zeroizing::new([0u8; CURVE_KEY_LEN]);
        OsRng.fill_bytes(seed.as_mut_slice());
        Self { encryption, signing: SigningKey::from_bytes(&seed) }
    }

    /// 明文 = X25519 私钥 ‖ Ed25519 种子（64 B）。
    fn from_plaintext(plaintext: &[u8]) -> Option<Self> {
        let (encryption, signing) = plaintext.split_at_checked(CURVE_KEY_LEN)?;
        let signing: &[u8; CURVE_KEY_LEN] = signing.try_into().ok()?;
        Some(Self {
            encryption: EncryptionPrivateKey::from_bytes(encryption).ok()?,
            signing: SigningKey::from_bytes(signing),
        })
    }

    fn plaintext(&self) -> Zeroizing<Vec<u8>> {
        let mut plaintext = Zeroizing::new(Vec::with_capacity(2 * CURVE_KEY_LEN));
        let mut encryption = self.encryption.to_bytes();
        plaintext.extend_from_slice(&encryption);
        encryption.zeroize();
        plaintext.extend_from_slice(self.signing.as_bytes());
        plaintext
    }

    pub(crate) fn public_keys(&self) -> BackupPublicKeys {
        BackupPublicKeys {
            encryption_public_key: X25519HkdfSha256::sk_to_pk(&self.encryption).to_bytes().to_vec(),
            signing_public_key: self.signing.verifying_key().to_bytes().to_vec(),
        }
    }

    pub(crate) fn encryption_private_key(&self) -> &EncryptionPrivateKey {
        &self.encryption
    }

    pub(crate) fn verifying_key(&self) -> VerifyingKey {
        self.signing.verifying_key()
    }

    fn signing_key_blob(&self) -> Zeroizing<Vec<u8>> {
        signing_key_blob_of(&self.signing)
    }
}

/// 签名私钥 blob：`b"BBS" ‖ version ‖ 32 B Ed25519 种子`。带魔数是为了和金库 key blob（`b"BKV"`）互不能混用。
fn signing_key_blob_of(signing: &SigningKey) -> Zeroizing<Vec<u8>> {
    let mut blob = Zeroizing::new(Vec::with_capacity(SIGNING_BLOB_LEN));
    blob.extend_from_slice(SIGNING_BLOB_MAGIC);
    blob.push(SIGNING_BLOB_VERSION);
    blob.extend_from_slice(signing.as_bytes());
    blob
}

pub(crate) fn signing_key_from_blob(blob: &[u8]) -> Result<SigningKey, KeyVaultError> {
    let header = SIGNING_BLOB_MAGIC.len();
    if blob.len() != SIGNING_BLOB_LEN || &blob[..header] != SIGNING_BLOB_MAGIC || blob[header] != SIGNING_BLOB_VERSION {
        return Err(KeyVaultError::InvalidKeyBlob);
    }
    let seed: &[u8; CURVE_KEY_LEN] = blob[header + 1..].try_into().map_err(|_| KeyVaultError::InvalidKeyBlob)?;
    Ok(SigningKey::from_bytes(seed))
}

pub(crate) fn encryption_public_key_from_bytes(bytes: &[u8]) -> Result<EncryptionPublicKey, KeyVaultError> {
    if bytes.len() != CURVE_KEY_LEN {
        return Err(KeyVaultError::InvalidKeyBlob);
    }
    EncryptionPublicKey::from_bytes(bytes).map_err(|_| KeyVaultError::InvalidKeyBlob)
}

fn seal_key_file(keys: &BackupKeyPair, password: &str, cost: KdfCost) -> Result<String, KeyVaultError> {
    let password = normalize_password(password);
    if !assess_normalized(&password).acceptable {
        return Err(KeyVaultError::WeakPassword);
    }
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);

    let public_keys = keys.public_keys();
    let mut file = KeyFile {
        format: FORMAT.to_owned(),
        version: FORMAT_VERSION,
        public_keys: PublicKeysHeader {
            encryption: BASE64.encode(&public_keys.encryption_public_key),
            signing: BASE64.encode(&public_keys.signing_public_key),
        },
        kdf: KdfHeader {
            name: KDF_NAME.to_owned(),
            version: ARGON2_VERSION,
            iterations: cost.iterations,
            memory_kib: cost.memory_kib,
            parallelism: cost.parallelism,
            salt: BASE64.encode(salt),
        },
        cipher: CipherHeader { name: CIPHER_NAME.to_owned(), nonce: BASE64.encode(nonce) },
        ciphertext: String::new(),
    };
    let key = derive_key(&password, &salt, cost)?;
    let cipher = XChaCha20Poly1305::new_from_slice(key.as_slice()).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    let aad = file.aad()?;
    let ciphertext = cipher
        .encrypt(&XNonce::from(nonce), Payload { msg: keys.plaintext().as_slice(), aad: &aad })
        .map_err(|_| KeyVaultError::MalformedEnvelope)?;
    file.ciphertext = BASE64.encode(ciphertext);
    serde_json::to_string(&file).map_err(|_| KeyVaultError::MalformedEnvelope)
}

fn parse(key_file_json: &str) -> Result<KeyFile, KeyVaultError> {
    let file: KeyFile = serde_json::from_str(key_file_json).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    let unsupported = |msg: &str| Err(KeyVaultError::UnsupportedEnvelope { msg: msg.to_owned() });
    if file.format != FORMAT {
        return unsupported("format");
    }
    if file.version != FORMAT_VERSION {
        return unsupported("version");
    }
    if file.kdf.name != KDF_NAME || file.kdf.version != ARGON2_VERSION {
        return unsupported("kdf");
    }
    if file.cipher.name != CIPHER_NAME {
        return unsupported("cipher");
    }
    if !file.cost().is_within_bounds() {
        return unsupported("kdf parameters out of range");
    }
    Ok(file)
}

fn decode_fixed<const N: usize>(b64: &str) -> Result<[u8; N], KeyVaultError> {
    let bytes = BASE64.decode(b64).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    <[u8; N]>::try_from(bytes.as_slice()).map_err(|_| KeyVaultError::MalformedEnvelope)
}

fn open_key_file(
    key_file_json: &str,
    password: &str,
    pinned: Option<&BackupPublicKeys>,
) -> Result<BackupKeyPair, KeyVaultError> {
    let file = parse(key_file_json)?;
    let salt = decode_fixed::<SALT_LEN>(&file.kdf.salt)?;
    let nonce = decode_fixed::<NONCE_LEN>(&file.cipher.nonce)?;
    let header_keys = BackupPublicKeys {
        encryption_public_key: BASE64
            .decode(&file.public_keys.encryption)
            .map_err(|_| KeyVaultError::MalformedEnvelope)?,
        signing_public_key: BASE64.decode(&file.public_keys.signing).map_err(|_| KeyVaultError::MalformedEnvelope)?,
    };
    let ciphertext = BASE64.decode(&file.ciphertext).map_err(|_| KeyVaultError::MalformedEnvelope)?;

    let key = derive_key(&normalize_password(password), &salt, file.cost())?;
    let cipher = XChaCha20Poly1305::new_from_slice(key.as_slice()).map_err(|_| KeyVaultError::MalformedEnvelope)?;
    let aad = file.aad()?;
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(&XNonce::from(nonce), Payload { msg: &ciphertext, aad: &aad })
            .map_err(|_| KeyVaultError::DecryptionFailed)?,
    );
    let keys = BackupKeyPair::from_plaintext(&plaintext).ok_or(KeyVaultError::DecryptionFailed)?;
    // 公钥对：私钥重算的必须等于头部写的；调用方钉过的必须等于这一对。任何一处不符 = 不是我们封的那份密钥文件
    let derived = keys.public_keys();
    if derived != header_keys || pinned.is_some_and(|pinned| *pinned != derived) {
        return Err(KeyVaultError::DecryptionFailed);
    }
    Ok(keys)
}

pub fn create(password: &str) -> Result<CreatedBackupKeys, KeyVaultError> {
    let keys = BackupKeyPair::generate();
    let key_file_json = seal_key_file(&keys, password, CURRENT_KDF)?;
    Ok(CreatedBackupKeys {
        key_file_json,
        public_keys: keys.public_keys(),
        signing_key_blob: keys.signing_key_blob().to_vec(),
    })
}

/// 密码解开的密钥文件。私钥只在本对象里，外语言拿到的是句柄；对象释放即清零。
#[derive(uniffi::Object)]
pub struct UnlockedBackupKeys {
    pub(crate) keys: BackupKeyPair,
}

impl std::fmt::Debug for UnlockedBackupKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UnlockedBackupKeys").field("public_keys", &self.keys.public_keys()).finish_non_exhaustive()
    }
}

pub fn unlock(
    key_file_json: &str,
    password: &str,
    pinned: Option<&BackupPublicKeys>,
) -> Result<Arc<UnlockedBackupKeys>, KeyVaultError> {
    Ok(Arc::new(UnlockedBackupKeys { keys: open_key_file(key_file_json, password, pinned)? }))
}

#[uniffi::export]
impl UnlockedBackupKeys {
    /// 这套密钥的两把公钥（恢复后新设备据此钉住）。
    pub fn public_keys(&self) -> BackupPublicKeys {
        self.keys.public_keys()
    }

    /// 签名私钥 blob（新设备恢复后由壳存进本机 Keychain）。
    pub fn signing_key_blob(&self) -> Vec<u8> {
        self.keys.signing_key_blob().to_vec()
    }

    /// 改密码：用新密码按当前 KDF 参数重封同一对私钥，返回新密钥文件。公钥不变 ⇒ 条目一个都不用动。
    /// 新密码不满足策略 ⇒ `WeakPassword`。
    pub fn rewrap_key_file(&self, new_password: String) -> Result<String, KeyVaultError> {
        let new_password = Zeroizing::new(new_password);
        seal_key_file(&self.keys, &new_password, CURRENT_KDF)
    }

    /// 打开一个条目（恢复）：验签 → 解封 → 核对明文与头部。伪造 / 篡改 / 换头一律 `DecryptionFailed`；
    /// 壳逐个调用，单个条目被拒不影响其余条目。
    pub fn open_entry(&self, file_json: String) -> Result<OpenedBackupEntry, KeyVaultError> {
        crate::backup_entry::open(&file_json, &self.keys)
    }
}
