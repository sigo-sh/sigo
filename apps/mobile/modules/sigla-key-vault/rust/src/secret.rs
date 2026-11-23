//! 非对称云备份（ADR-0183）的秘密与钱包种类。

use serde::{Deserialize, Serialize};

/// 被备份的秘密。只有 seed 熵与导入私钥两种；静默档 key 与派生私钥不备份（ADR-0177 决策 5）。
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum BackupSecret {
    Seed { entropy: Vec<u8> },
    ImportedKey { private_key: Vec<u8> },
}

impl zeroize::Zeroize for BackupSecret {
    fn zeroize(&mut self) {
        match self {
            BackupSecret::Seed { entropy } => entropy.zeroize(),
            BackupSecret::ImportedKey { private_key } => private_key.zeroize(),
        }
    }
}

impl std::fmt::Debug for BackupSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            BackupSecret::Seed { .. } => "BackupSecret::Seed(<redacted>)",
            BackupSecret::ImportedKey { .. } => "BackupSecret::ImportedKey(<redacted>)",
        })
    }
}

/// 被备份的本地钱包种类（与 `@sigla/wallet` 的 `LocalWalletKind` 同名同值）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum BackupKind {
    Seed,
    ImportedKey,
}
