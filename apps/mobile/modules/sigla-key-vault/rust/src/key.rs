//! 金库 key：私钥 + 所属签名档，打包成壳落盘用的自描述 blob。
//!
//! 档位写进 blob 本身而不是让壳另传参数——壳只能原样搬运 blob，没有「同一把私钥换个档位再签」的入口
//! （ADR-0177 决策 3：同一把 key 永不跨档）。
//!
//! blob 不带 MAC：档位的完整性依赖壳的存储完整性（Keychain / Keystore 条目只有本 App 可写，SIGLA-1479 的 ACL）。
//! 能篡改 Keychain 条目的攻击者已经能直接读私钥，再加 MAC 不提高门槛。

use std::fmt;

use alloy_primitives::Address;
use k256::ecdsa::SigningKey;
use rand_core::OsRng;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::error::KeyVaultError;

/// 私钥长度（secp256k1 标量）。
pub const PRIVATE_KEY_LEN: usize = 32;

const BLOB_MAGIC: &[u8; 3] = b"BKV";
const BLOB_VERSION: u8 = 1;
const BLOB_LEN: usize = BLOB_MAGIC.len() + 2 + PRIVATE_KEY_LEN;

/// key 所属的签名档角色。`Master` 可签确认档 typed data 与 EVM 交易档；`Silent` 只签静默档。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum KeyRole {
    Master,
    Silent,
}

impl KeyRole {
    const fn tag(self) -> u8 {
        match self {
            KeyRole::Master => 1,
            KeyRole::Silent => 2,
        }
    }

    fn from_tag(tag: u8) -> Option<Self> {
        match tag {
            1 => Some(KeyRole::Master),
            2 => Some(KeyRole::Silent),
            _ => None,
        }
    }
}

/// 一把金库 key。`SigningKey` 自带 `ZeroizeOnDrop`，离开作用域即清零；`role` 不是秘密。
#[derive(ZeroizeOnDrop)]
pub struct VaultKey {
    #[zeroize(skip)]
    role: KeyRole,
    signing_key: SigningKey,
}

impl VaultKey {
    pub fn from_private_key(role: KeyRole, private_key: &[u8]) -> Result<Self, KeyVaultError> {
        if private_key.len() != PRIVATE_KEY_LEN {
            return Err(KeyVaultError::InvalidPrivateKey);
        }
        let signing_key = SigningKey::from_slice(private_key).map_err(|_| KeyVaultError::InvalidPrivateKey)?;
        Ok(Self { role, signing_key })
    }

    /// 随机生成（OS CSPRNG）。静默档 key 只走这条：不从 seed 派生、不备份（ADR-0177 决策 4）。
    pub fn random(role: KeyRole) -> Self {
        Self { role, signing_key: SigningKey::random(&mut OsRng) }
    }

    pub fn from_signing_key(role: KeyRole, signing_key: SigningKey) -> Self {
        Self { role, signing_key }
    }

    /// 解析壳落盘的 blob：`b"BKV" ‖ version ‖ role ‖ 32 B 私钥`。
    pub fn from_blob(blob: &[u8]) -> Result<Self, KeyVaultError> {
        let header = BLOB_MAGIC.len();
        if blob.len() != BLOB_LEN || &blob[..header] != BLOB_MAGIC || blob[header] != BLOB_VERSION {
            return Err(KeyVaultError::InvalidKeyBlob);
        }
        let role = KeyRole::from_tag(blob[header + 1]).ok_or(KeyVaultError::InvalidKeyBlob)?;
        Self::from_private_key(role, &blob[header + 2..]).map_err(|_| KeyVaultError::InvalidKeyBlob)
    }

    pub fn to_blob(&self) -> Zeroizing<Vec<u8>> {
        let mut blob = Zeroizing::new(Vec::with_capacity(BLOB_LEN));
        blob.extend_from_slice(BLOB_MAGIC);
        blob.push(BLOB_VERSION);
        blob.push(self.role.tag());
        blob.extend_from_slice(self.private_key_bytes().as_slice());
        blob
    }

    pub fn role(&self) -> KeyRole {
        self.role
    }

    pub fn address(&self) -> Address {
        Address::from_public_key(self.signing_key.verifying_key())
    }

    pub fn signing_key(&self) -> &SigningKey {
        &self.signing_key
    }

    pub fn private_key_bytes(&self) -> Zeroizing<[u8; PRIVATE_KEY_LEN]> {
        let mut field_bytes = self.signing_key.to_bytes();
        let mut out = Zeroizing::new([0u8; PRIVATE_KEY_LEN]);
        out.copy_from_slice(&field_bytes);
        field_bytes[..].zeroize();
        out
    }
}

/// 脱敏：只打印档位与地址，永不打印私钥。
impl fmt::Debug for VaultKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VaultKey").field("role", &self.role).field("address", &self.address()).finish_non_exhaustive()
    }
}
