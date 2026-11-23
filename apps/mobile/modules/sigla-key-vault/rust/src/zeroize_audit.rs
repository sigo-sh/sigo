//! zeroize 覆盖断言（AC）：crate 内每一种持私钥 / seed / 熵 / 派生 key 的类型都必须 `ZeroizeOnDrop`。
//! 本 crate 自有类型一律 `#[derive(ZeroizeOnDrop)]`（真实 Drop，不是手写标记）；第三方类型靠其上游实现。
//! 新增持秘密的类型却没进这张表 = review 要拦的缺口；表里的类型一旦失去 `ZeroizeOnDrop`，这里编译失败。
//!
//! | 秘密 | 承载类型 |
//! |---|---|
//! | 私钥（签名期，含批签 `sign_batch` / 建号登录预授权 `sign_preauthorized_login`） | `VaultKey`（内含 k256 `SigningKey`），由 `Zeroizing` 包住的 blob 解出、签完整批即 drop |
//! | 私钥字节 / key blob | `Zeroizing<[u8; 32]>` / `Zeroizing<Vec<u8>>` |
//! | 熵 / 助记词 | `Zeroizing<Vec<u8>>` / bip39 `Mnemonic` / `Zeroizing<String>`（规范化后的短语） |
//! | BIP-39 seed | `Zeroizing<[u8; 64]>` |
//! | BIP-32 中间节点（私钥 + chain code） | `hd::ExtendedPrivateKey` |
//! | HMAC-SHA512 输出 I | `Zeroizing<[u8; 64]>` |
//! | 备份明文 / 派生出的 AEAD key | `Zeroizing<Vec<u8>>` / `Zeroizing<[u8; 32]>` |
//! | AEAD cipher 状态 | `XChaCha20Poly1305` |
//! | FFI 传入的 `BackupSecret` | `SecretGuard` |
//! | 备份密码 | `Zeroizing<String>` |
//! | 非对称备份：Ed25519 签名私钥（静默封装 / 解开的密钥文件） | ed25519-dalek `SigningKey`（`zeroize` feature） |
//! | 非对称备份：X25519 加密私钥（只在解开的密钥文件里） | hpke `PrivateKey`（内含 `x25519_dalek::StaticSecret`，hpke 对它开了 `zeroize` feature；hpke 不 re-export x25519-dalek，无法在此编译期断言，靠上游实现） |
//! | 两把备份私钥的合体 / 解开的密钥文件 | `BackupKeyPair` / `UnlockedBackupKeys`（字段即上两行） |
//! | 签名私钥 blob（crate 内）、密钥文件明文、条目明文 | `Zeroizing<Vec<u8>>`；出 FFI 的 `signing_key_blob` 拷贝同下文「已知残余面」 |
//!
//! 原子批签（SIGLA-1500）：`PreparedBatch` 只存公开内容（digest、未签交易、CCTP 授权参数），不持任何秘密；
//! `sign_batch` 的 key blob 入参一进来就包进 `Zeroizing`，与单签入口同一条路径。CCTP 意图的 EIP-3009 签名不是秘密
//! （嵌在 raw tx calldata 里上链），但除 raw tx 外不经任何返回值出原生。
//!
//! **已知残余面（接受）**：跨 FFI 的秘密（`VaultKeyMaterial.key_blob`、熵、单词、导出私钥、`OpenedBackupEntry::Secret` 里恢复出的秘密，
//! 与传入的 lifted 缓冲）
//! 由 UniFFI 序列化进 `RustBuffer`，那份拷贝随 RustBuffer 释放而不清零——UniFFI 不提供可清零的缓冲类型。
//! 缓解：秘密只在必要的调用上过界（签名不过界，只传 blob），外语言侧在用完后自行覆写（SIGLA-1479 壳）。
//!
//! 第三方内部的临时状态（HMAC / SHA-512 的内部 block、Argon2 工作内存由 argon2 `zeroize` feature 清零）
//! 不在本 crate 控制面内；k256 标量运算的中间值用后手动 `zeroize()`（见 `hd.rs`）。

use zeroize::{ZeroizeOnDrop, Zeroizing};

fn assert_zeroize_on_drop<T: ZeroizeOnDrop>() {}

#[test]
fn every_secret_bearing_type_zeroizes_on_drop() {
    assert_zeroize_on_drop::<crate::key::VaultKey>();
    assert_zeroize_on_drop::<k256::ecdsa::SigningKey>();
    assert_zeroize_on_drop::<crate::hd::ExtendedPrivateKey>();
    assert_zeroize_on_drop::<bip39::Mnemonic>();
    assert_zeroize_on_drop::<chacha20poly1305::XChaCha20Poly1305>();
    assert_zeroize_on_drop::<crate::SecretGuard>();
    assert_zeroize_on_drop::<Zeroizing<[u8; 32]>>();
    assert_zeroize_on_drop::<Zeroizing<[u8; 64]>>();
    assert_zeroize_on_drop::<Zeroizing<Vec<u8>>>();
    assert_zeroize_on_drop::<Zeroizing<String>>();
    assert_zeroize_on_drop::<ed25519_dalek::SigningKey>();
}

/// 批签 / 建号登录预授权签名（SIG-232）与单签同一条 key 生命周期：blob 包 `Zeroizing`、`VaultKey` 签完即 drop
/// （编译期见上表；这里守调用形态）。
#[test]
fn batch_signing_wraps_the_key_blob() {
    let source = include_str!("lib.rs");
    for entry_point in ["\nfn sign_batch_at(", "\nfn sign_preauthorized_login_at("] {
        let entry = source.split(entry_point).nth(1).and_then(|rest| rest.split("\n}\n").next()).unwrap();
        assert!(
            entry.contains("Zeroizing::new(key_blob)") && entry.contains("VaultKey::from_blob(&key_blob)"),
            "{entry_point}: {entry}"
        );
    }
}

#[test]
fn debug_output_is_redacted() {
    use crate::key::{KeyRole, VaultKey};
    let private_key = [0x42u8; 32];
    let key = VaultKey::from_private_key(KeyRole::Master, &private_key).unwrap();
    let rendered = format!("{key:?}");
    assert!(rendered.contains("Master") && !rendered.contains("4242"), "{rendered}");

    let material = crate::import_master_key(private_key.to_vec()).unwrap();
    let rendered = format!("{material:?}");
    assert!(rendered.contains(&material.address) && !rendered.contains("key_blob"), "{rendered}");
}
