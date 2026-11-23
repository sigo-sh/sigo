#![allow(clippy::unwrap_used)]
//! 非对称云备份格式（ADR-0183，SIGLA-1542）：只经 crate 公开入口（= UniFFI 出口 + `testing` 时钟注入）断言外部行为。

use sigla_key_vault::{
    create_backup_keys, inspect_backup_entry, mnemonic_entropy_from_phrase, seal_backup_secret,
    seal_backup_wallet_metadata, unlock_backup_keys, BackupAccount, BackupEntryKind, BackupKind, BackupSecret,
    BackupWalletMetadata, CreatedBackupKeys, KeyVaultError, OpenedBackupEntry,
};

const PASSWORD: &str = "violet-harbor-71-quietly";
const WRONG_PASSWORD: &str = "violet-harbor-71-quietlY";
/// anvil 默认助记词「test test … junk」与其 index-0 地址（viem 向量同值）。
const ANVIL_PHRASE: &str = "test test test test test test test test test test test junk";
const ANVIL_ADDRESS: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

fn anvil_seed() -> BackupSecret {
    BackupSecret::Seed { entropy: mnemonic_entropy_from_phrase(ANVIL_PHRASE.to_owned()).unwrap() }
}

fn anvil_metadata() -> BackupWalletMetadata {
    BackupWalletMetadata {
        vault_id: ANVIL_ADDRESS.to_owned(),
        kind: BackupKind::Seed,
        wallet_name: Some("Recovery phrase 1".to_owned()),
        accounts: vec![
            BackupAccount { index: 0, name: Some("Main".to_owned()), hidden: false },
            BackupAccount { index: 1, name: None, hidden: true },
            BackupAccount { index: 7, name: Some("Cold".to_owned()), hidden: false },
        ],
    }
}

fn seal_secret(keys: &CreatedBackupKeys, secret: BackupSecret) -> String {
    seal_backup_secret(secret, keys.public_keys.encryption_public_key.clone(), keys.signing_key_blob.clone())
        .unwrap()
        .file_json
}

#[test]
fn key_file_unlocks_with_its_password_and_yields_the_pinned_public_keys() {
    let created = create_backup_keys(PASSWORD.to_owned()).unwrap();
    assert_eq!(created.public_keys.encryption_public_key.len(), 32);
    assert_eq!(created.public_keys.signing_public_key.len(), 32);

    let unlocked = unlock_backup_keys(created.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    assert_eq!(unlocked.public_keys(), created.public_keys);
    assert_eq!(unlocked.signing_key_blob(), created.signing_key_blob);

    let wrong = unlock_backup_keys(created.key_file_json, WRONG_PASSWORD.to_owned(), None).map(|_| ());
    assert!(matches!(wrong, Err(KeyVaultError::DecryptionFailed)));
}

#[test]
fn changing_the_password_rewraps_only_the_key_file() {
    let created = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let unlocked = unlock_backup_keys(created.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    let new_password = "amber-lantern-58-softly";
    let rewrapped = unlocked.rewrap_key_file(new_password.to_owned()).unwrap();

    // 新密码打得开、公钥不变（已上传的条目原样可开，见 entries 用例）；旧密码打不开新文件
    let reopened = unlock_backup_keys(rewrapped.clone(), new_password.to_owned(), Some(created.public_keys.clone()));
    assert_eq!(reopened.unwrap().public_keys(), created.public_keys);
    assert!(matches!(
        unlock_backup_keys(rewrapped, PASSWORD.to_owned(), None).map(|_| ()),
        Err(KeyVaultError::DecryptionFailed)
    ));
    // 新密码同样过密码策略
    assert!(matches!(unlocked.rewrap_key_file("short-p1".to_owned()), Err(KeyVaultError::WeakPassword)));
}

#[test]
fn weak_password_creates_nothing() {
    assert!(matches!(create_backup_keys("passwordpassword".to_owned()), Err(KeyVaultError::WeakPassword)));
}

#[test]
fn key_file_with_foreign_public_keys_is_rejected_like_a_wrong_password() {
    let ours = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let theirs = create_backup_keys(PASSWORD.to_owned()).unwrap();
    // 云端密钥文件被换成另一套（哪怕密码相同）：与本机钉住的不符
    let swapped = unlock_backup_keys(theirs.key_file_json.clone(), PASSWORD.to_owned(), Some(ours.public_keys.clone()));
    assert!(matches!(swapped.map(|_| ()), Err(KeyVaultError::DecryptionFailed)));

    // 明文头的公钥被改：进了 AAD，解不开
    let mut file: serde_json::Value = serde_json::from_str(&ours.key_file_json).unwrap();
    file["publicKeys"]["signing"] =
        serde_json::from_str::<serde_json::Value>(&theirs.key_file_json).unwrap()["publicKeys"]["signing"].clone();
    let tampered = unlock_backup_keys(file.to_string(), PASSWORD.to_owned(), None);
    let error = tampered.map(|_| ()).unwrap_err();
    assert!(matches!(error, KeyVaultError::DecryptionFailed));
    assert_eq!(error.to_string(), "backup could not be decrypted");

    // 密文 / salt / nonce / KDF 参数被改：与错误密码同一个失败
    for (case, file) in [
        (
            "ciphertext",
            mutate(&ours.key_file_json, |v| {
                let mut bytes = base64_decode(v["ciphertext"].as_str().unwrap());
                bytes[0] ^= 1;
                v["ciphertext"] = serde_json::Value::from(base64_of(&bytes));
            }),
        ),
        ("salt", mutate(&ours.key_file_json, |v| v["kdf"]["salt"] = serde_json::Value::from(base64_of(&[9u8; 16])))),
        (
            "nonce",
            mutate(&ours.key_file_json, |v| v["cipher"]["nonce"] = serde_json::Value::from(base64_of(&[9u8; 24]))),
        ),
        ("iterations", mutate(&ours.key_file_json, |v| v["kdf"]["iterations"] = serde_json::Value::from(2))),
    ] {
        let error = unlock_backup_keys(file, PASSWORD.to_owned(), None).map(|_| ()).unwrap_err();
        assert!(matches!(error, KeyVaultError::DecryptionFailed), "{case}: {error:?}");
    }
}

#[test]
fn every_entry_kind_round_trips_through_the_unlocked_keys() {
    let keys = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let encryption = || keys.public_keys.encryption_public_key.clone();
    let signing = || keys.signing_key_blob.clone();

    let secret = seal_backup_secret(anvil_seed(), encryption(), signing()).unwrap();
    assert_eq!(secret.info.vault_id, ANVIL_ADDRESS);
    assert_eq!(secret.info.kind, BackupEntryKind::Seed);
    // 明文头不需要密码就能读（恢复前只显示条目数）
    assert_eq!(inspect_backup_entry(secret.file_json.clone()).unwrap(), secret.info);

    let metadata = seal_backup_wallet_metadata(anvil_metadata(), encryption(), signing()).unwrap();
    assert_eq!(metadata.info.vault_id, ANVIL_ADDRESS);
    assert_eq!(metadata.info.kind, BackupEntryKind::WalletMetadata);
    // 助记词名只在密文里
    assert!(!metadata.file_json.contains("Recovery phrase"));

    let unlocked = unlock_backup_keys(keys.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    assert_eq!(
        unlocked.open_entry(secret.file_json.clone()).unwrap(),
        OpenedBackupEntry::Secret { info: secret.info.clone(), secret: anvil_seed() }
    );
    assert_eq!(
        unlocked.open_entry(metadata.file_json.clone()).unwrap(),
        OpenedBackupEntry::WalletMetadata { info: metadata.info.clone(), metadata: anvil_metadata() }
    );

    // 改密码之后：条目一字不动，用新密码解开的同一套密钥照样打开
    let new_password = "amber-lantern-58-softly";
    let rewrapped = unlocked.rewrap_key_file(new_password.to_owned()).unwrap();
    let after = unlock_backup_keys(rewrapped, new_password.to_owned(), Some(keys.public_keys.clone())).unwrap();
    assert_eq!(
        after.open_entry(secret.file_json).unwrap(),
        OpenedBackupEntry::Secret { info: secret.info, secret: anvil_seed() }
    );
}

#[test]
fn imported_key_entry_carries_its_address_as_vault_id() {
    let keys = create_backup_keys(PASSWORD.to_owned()).unwrap();
    // viem「legal …」向量 index-0 私钥
    let private_key =
        alloy_primitives::hex::decode("ff25e57518abf6647749e5ebffbd8ab4382519f5f7a7d82db5365b18e464f4df").unwrap();
    let file = seal_secret(&keys, BackupSecret::ImportedKey { private_key: private_key.clone() });
    let info = inspect_backup_entry(file.clone()).unwrap();
    assert_eq!(info.vault_id, "0x2f826cb22E80a2c40f149Ecb92b2Fa5ecBf67170");
    assert_eq!(info.kind, BackupEntryKind::ImportedKey);
    let unlocked = unlock_backup_keys(keys.key_file_json, PASSWORD.to_owned(), None).unwrap();
    assert_eq!(
        unlocked.open_entry(file).unwrap(),
        OpenedBackupEntry::Secret { info, secret: BackupSecret::ImportedKey { private_key } }
    );
}

fn assert_rejected(result: Result<OpenedBackupEntry, KeyVaultError>, case: &str) {
    let error = result.unwrap_err();
    assert!(matches!(error, KeyVaultError::DecryptionFailed), "{case}: {error:?}");
    // 与错误密码同一个变体、同一句文案：拿不到「伪造 / 篡改 / 换头」之间的任何区分
    assert_eq!(error.to_string(), "backup could not be decrypted", "{case}");
}

fn mutate(file: &str, f: impl FnOnce(&mut serde_json::Value)) -> String {
    let mut value: serde_json::Value = serde_json::from_str(file).unwrap();
    f(&mut value);
    value.to_string()
}

#[test]
fn forged_entries_sealed_with_only_the_public_key_are_rejected() {
    let victim = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let attacker = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let unlocked = unlock_backup_keys(victim.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    let victim_encryption = victim.public_keys.encryption_public_key.clone();

    // 攻击者只有受害者的加密公钥（钉在设备上、也写在密钥文件明文头里）：能封出合法密文，但只能用自己的 key 签
    let attacker_seed = BackupSecret::Seed { entropy: vec![7u8; 16] };
    let forged_secret = seal_backup_secret(attacker_seed, victim_encryption.clone(), attacker.signing_key_blob.clone());
    assert_rejected(unlocked.open_entry(forged_secret.unwrap().file_json), "forged secret");

    let forged_metadata =
        seal_backup_wallet_metadata(anvil_metadata(), victim_encryption.clone(), attacker.signing_key_blob.clone());
    assert_rejected(unlocked.open_entry(forged_metadata.unwrap().file_json), "forged metadata");

    // 合法签名但封给了别的加密公钥：签名过、HPKE 解不开
    let other_recipient = seal_backup_secret(
        anvil_seed(),
        attacker.public_keys.encryption_public_key.clone(),
        victim.signing_key_blob.clone(),
    );
    assert_rejected(unlocked.open_entry(other_recipient.unwrap().file_json), "other recipient");

    // 去掉 / 换掉签名
    let genuine = seal_secret(&victim, anvil_seed());
    let zero_signature = mutate(&genuine, |v| v["signature"] = serde_json::Value::from(base64_of(&[0u8; 64])));
    assert_rejected(unlocked.open_entry(zero_signature), "zeroed signature");
    let truncated_signature = mutate(&genuine, |v| v["signature"] = serde_json::Value::from(""));
    assert_rejected(unlocked.open_entry(truncated_signature), "empty signature");
    assert!(unlocked.open_entry(genuine).is_ok());
}

#[test]
fn tampered_plaintext_header_is_rejected() {
    let keys = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let unlocked = unlock_backup_keys(keys.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    let genuine = seal_secret(&keys, anvil_seed());
    let other = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    for (case, file) in [
        ("vaultId", mutate(&genuine, |v| v["vaultId"] = serde_json::Value::from(other))),
        ("kind", mutate(&genuine, |v| v["kind"] = serde_json::Value::from("importedKey"))),
        ("sealedAtMs", mutate(&genuine, |v| v["sealedAtMs"] = serde_json::Value::from(1))),
        ("enc", mutate(&genuine, |v| v["hpke"]["enc"] = serde_json::Value::from(base64_of(&[9u8; 32])))),
        (
            "ciphertext",
            mutate(&genuine, |v| {
                let mut bytes = base64_decode(v["ciphertext"].as_str().unwrap());
                bytes[0] ^= 1;
                v["ciphertext"] = serde_json::Value::from(base64_of(&bytes));
            }),
        ),
    ] {
        // 头部可被任意改写（清单会显示假头），但打开时一定被拦下
        assert!(inspect_backup_entry(file.clone()).is_ok(), "{case}");
        assert_rejected(unlocked.open_entry(file), case);
    }

    // 元数据条目的头部被换成别的钱包：签名覆盖头部，拒
    let metadata = seal_backup_wallet_metadata(
        anvil_metadata(),
        keys.public_keys.encryption_public_key.clone(),
        keys.signing_key_blob.clone(),
    )
    .unwrap();
    let swapped = mutate(&metadata.file_json, |v| v["vaultId"] = serde_json::Value::from(other));
    assert_rejected(unlocked.open_entry(swapped), "metadata vaultId");
    let as_secret = mutate(&metadata.file_json, |v| v["kind"] = serde_json::Value::from("seed"));
    assert_rejected(unlocked.open_entry(as_secret), "metadata kind");
}

fn base64_of(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn base64_decode(text: &str) -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.decode(text).unwrap()
}
