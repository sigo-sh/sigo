//! 备份密码 KDF：Argon2id v1.3 派生 256 bit AEAD key，封装非对称备份的密钥文件（`backup_keys.rs`）。
//!
//! 参数出处：RFC 9106 §4 / OWASP Password Storage Cheat Sheet（Argon2id 推荐档之上）。

use argon2::{Algorithm, Argon2, Params, Version};
use zeroize::Zeroizing;

use crate::error::KeyVaultError;

pub(crate) const KDF_NAME: &str = "argon2id";
/// Argon2 v1.3（`Version::V0x13`）写进文件头的版本号。
pub(crate) const ARGON2_VERSION: u32 = Version::V0x13 as u32;
pub(crate) const SALT_LEN: usize = 16;
pub(crate) const KEY_LEN: usize = 32;

/// 当前封装参数。
pub(crate) const CURRENT_KDF: KdfCost = KdfCost { iterations: 3, memory_kib: 128 * 1024, parallelism: 4 };

/// 打开时接受的参数上界：挡构造出来的超大参数把手机内存 / 时间耗尽。
const MAX_ITERATIONS: u32 = 16;
const MAX_MEMORY_KIB: u32 = 256 * 1024;
const MAX_PARALLELISM: u32 = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct KdfCost {
    pub iterations: u32,
    pub memory_kib: u32,
    pub parallelism: u32,
}

impl KdfCost {
    /// 文件头里的参数是否在可接受范围内（打开前判，越界不跑 Argon2）。
    pub(crate) fn is_within_bounds(self) -> bool {
        (1..=MAX_ITERATIONS).contains(&self.iterations)
            && self.memory_kib <= MAX_MEMORY_KIB
            && (1..=MAX_PARALLELISM).contains(&self.parallelism)
    }
}

pub(crate) fn derive_key(
    password: &str,
    salt: &[u8],
    cost: KdfCost,
) -> Result<Zeroizing<[u8; KEY_LEN]>, KeyVaultError> {
    let params = Params::new(cost.memory_kib, cost.iterations, cost.parallelism, Some(KEY_LEN))
        .map_err(|_| KeyVaultError::UnsupportedEnvelope { msg: "kdf parameters".to_owned() })?;
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, key.as_mut_slice())
        .map_err(|_| KeyVaultError::UnsupportedEnvelope { msg: "kdf parameters".to_owned() })?;
    Ok(key)
}
