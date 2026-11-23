#![allow(clippy::unwrap_used)]
//! 非对称云备份格式向量（fixtures/cloud-backup-vectors.json，ADR-0183 / SIGLA-1542）：入库的密钥文件与条目文件就是格式契约本身——
//! iOS 与 Android 壳调的是同一份核心、原样搬文件字节，这里打得开 ⇒ 两端互通。改了格式而这里红，就是把用户已上传的备份全废了。
//!
//! `cases` / `rejectedCases` 由本测试生成（只在有意改格式时：`SIGLA_REGEN_CLOUD_BACKUP_VECTORS=1 cargo test --test
//! cloud_backup_vectors`，再跑一次不带变量的确认全绿）；`deviceCases` 是真机 / 模拟器上 App 实封的文件原样入库，不重生成——
//! 收一套设备实封：`SIGLA_ADD_DEVICE_CASE=<云端目录> SIGLA_DEVICE_CASE_NAME=<名字> cargo test --test cloud_backup_vectors`
//! （目录里是 App 写出的 `*.siglabackup` 原样，密码 = `PASSWORD`，见 fixture 的 `deviceCasesNote`）。秘密全部取自 viem 向量里的
//! 公开测试助记词 / 私钥。

mod common;

use alloy_primitives::hex;
use common::{decode_hex, vectors};
use serde_json::{json, Value};
use sigla_key_vault::testing::{seal_backup_secret_at, seal_backup_wallet_metadata_at};
use sigla_key_vault::{
    create_backup_keys, inspect_backup_entry, mnemonic_entropy_from_phrase, unlock_backup_keys, BackupAccount,
    BackupEntryKind, BackupKind, BackupPublicKeys, BackupSecret, BackupWalletMetadata, KeyVaultError,
    OpenedBackupEntry,
};

const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/cloud-backup-vectors.json");
/// 固定封装时间（2026-10-21T00:00:00Z），让重生成的明文头可比对。
const SEALED_AT_MS: u64 = 1_792_540_800_000;
const PASSWORD: &str = "violet-harbor-71-quietly";
/// 改密码后的新密码：NFC 前后形态不同的字符一并覆盖跨端规范化。
const NEW_PASSWORD: &str = "café au lait mañana 2026";
const WRONG_PASSWORD: &str = "violet-harbor-71-quietlY";

fn fixture() -> Value {
    serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap()
}

fn mnemonic_phrase(first_word: &str) -> String {
    vectors()["mnemonics"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["phrase"].as_str().unwrap().starts_with(first_word))
        .unwrap()["phrase"]
        .as_str()
        .unwrap()
        .to_owned()
}

fn imported_private_key_hex() -> String {
    let viem = vectors();
    let legal =
        viem["mnemonics"].as_array().unwrap().iter().find(|c| c["phrase"].as_str().unwrap().starts_with("legal "));
    legal.unwrap()["accounts"][0]["privateKey"].as_str().unwrap().to_owned()
}

fn kind_name(kind: BackupEntryKind) -> &'static str {
    match kind {
        BackupEntryKind::Seed => "seed",
        BackupEntryKind::ImportedKey => "importedKey",
        BackupEntryKind::WalletMetadata => "walletMetadata",
    }
}

/// 打开结果 → 向量里的 `expected` 形状（JSON，与语言无关，两壳对拍同一份）。
fn expected_of(opened: &OpenedBackupEntry) -> Value {
    let account = |a: &BackupAccount| json!({ "index": a.index, "name": a.name, "hidden": a.hidden });
    match opened {
        OpenedBackupEntry::Secret { info, secret } => {
            let (kind, bytes) = match secret {
                BackupSecret::Seed { entropy } => ("seed", entropy),
                BackupSecret::ImportedKey { private_key } => ("importedKey", private_key),
            };
            json!({
                "vaultId": info.vault_id, "kind": kind_name(info.kind), "sealedAtMs": info.sealed_at_ms,
                "secret": { "kind": kind, "hex": hex::encode_prefixed(bytes) },
            })
        }
        OpenedBackupEntry::WalletMetadata { info, metadata } => json!({
            "vaultId": info.vault_id, "kind": kind_name(info.kind), "sealedAtMs": info.sealed_at_ms,
            "metadata": {
                "vaultId": metadata.vault_id,
                "kind": match metadata.kind { BackupKind::Seed => "seed", BackupKind::ImportedKey => "importedKey" },
                "walletName": metadata.wallet_name,
                "accounts": metadata.accounts.iter().map(account).collect::<Vec<_>>(),
            },
        }),
    }
}

/// 只在显式要求时重封：密钥、salt、nonce、HPKE 临时密钥都是随机的，每次重生成都会变，平时必须读入库那份。
fn regenerate() {
    let keys = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let attacker = create_backup_keys(PASSWORD.to_owned()).unwrap();
    let encryption = || keys.public_keys.encryption_public_key.clone();
    let signing = || keys.signing_key_blob.clone();
    let anvil_entropy = mnemonic_entropy_from_phrase(mnemonic_phrase("test ")).unwrap();
    let anvil_address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

    let entries = [
        (
            "seed-secret",
            seal_backup_secret_at(
                BackupSecret::Seed { entropy: anvil_entropy.clone() },
                encryption(),
                signing(),
                SEALED_AT_MS,
            ),
        ),
        (
            "imported-key-secret",
            seal_backup_secret_at(
                BackupSecret::ImportedKey { private_key: decode_hex(&imported_private_key_hex()) },
                encryption(),
                signing(),
                SEALED_AT_MS,
            ),
        ),
        (
            "seed-wallet-metadata",
            seal_backup_wallet_metadata_at(
                BackupWalletMetadata {
                    vault_id: anvil_address.to_owned(),
                    kind: BackupKind::Seed,
                    wallet_name: Some("Recovery phrase 1".to_owned()),
                    accounts: vec![
                        BackupAccount { index: 0, name: Some("Main".to_owned()), hidden: false },
                        BackupAccount { index: 1, name: Some("Trading".to_owned()), hidden: true },
                        BackupAccount { index: 7, name: None, hidden: false },
                    ],
                },
                encryption(),
                signing(),
                SEALED_AT_MS,
            ),
        ),
        (
            "imported-key-wallet-metadata",
            seal_backup_wallet_metadata_at(
                BackupWalletMetadata {
                    vault_id: "0x2f826cb22E80a2c40f149Ecb92b2Fa5ecBf67170".to_owned(),
                    kind: BackupKind::ImportedKey,
                    wallet_name: None,
                    accounts: vec![BackupAccount { index: 0, name: Some("Old wallet".to_owned()), hidden: false }],
                },
                encryption(),
                signing(),
                SEALED_AT_MS,
            ),
        ),
    ];
    let unlocked = unlock_backup_keys(keys.key_file_json.clone(), PASSWORD.to_owned(), None).unwrap();
    let mut cases = Vec::new();
    for (name, sealed) in entries {
        let sealed = sealed.unwrap();
        let expected = expected_of(&unlocked.open_entry(sealed.file_json.clone()).unwrap());
        cases.push(json!({ "name": name, "file": sealed.file_json, "expected": expected }));
    }

    // 拒绝向量：伪造（只用加密公钥封、攻击者签名）与篡改明文头，两壳都必须报同一个解密失败
    let forged = seal_backup_secret_at(
        BackupSecret::Seed { entropy: mnemonic_entropy_from_phrase(mnemonic_phrase("legal ")).unwrap() },
        encryption(),
        attacker.signing_key_blob.clone(),
        SEALED_AT_MS,
    )
    .unwrap();
    let genuine_seed = cases[0]["file"].as_str().unwrap();
    let mut header_swapped: Value = serde_json::from_str(genuine_seed).unwrap();
    header_swapped["vaultId"] = Value::from("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    let mut resealed_at: Value = serde_json::from_str(genuine_seed).unwrap();
    resealed_at["sealedAtMs"] = Value::from(SEALED_AT_MS + 1);
    let rejected = json!([
        { "name": "forged-with-public-key-only", "file": forged.file_json },
        { "name": "plaintext-header-vault-id-swapped", "file": header_swapped.to_string() },
        { "name": "plaintext-header-sealed-at-changed", "file": resealed_at.to_string() },
    ]);

    let mut doc = if std::path::Path::new(FIXTURE).exists() { fixture() } else { json!({}) };
    doc["comment"] = Value::from(
        "SIGLA-1542 非对称云备份格式契约（ADR-0183）。秘密为公开测试向量；keyFile / rewrappedKeyFile / cases / rejectedCases 由 tests/cloud_backup_vectors.rs 生成，deviceCases 为 App 实封原样入库，勿手改。",
    );
    doc["keyFile"] = json!({
        "password": PASSWORD,
        "publicKeys": {
            "encryption": hex::encode_prefixed(&keys.public_keys.encryption_public_key),
            "signing": hex::encode_prefixed(&keys.public_keys.signing_public_key),
        },
        "file": keys.key_file_json,
    });
    doc["rewrappedKeyFile"] =
        json!({ "password": NEW_PASSWORD, "file": unlocked.rewrap_key_file(NEW_PASSWORD.to_owned()).unwrap() });
    doc["cases"] = Value::from(cases);
    doc["rejectedCases"] = rejected;
    if doc.get("deviceCases").is_none() {
        doc["deviceCases"] = json!([]);
    }
    doc["deviceCasesNote"] = Value::from(DEVICE_CASES_NOTE);
    std::fs::write(FIXTURE, serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
}

const DEVICE_CASES_NOTE: &str = "App 打开 iCloud 开关后写出的文件原样入库（SIGLA-1549 起），每条形如 { name, keyFile: { password, file }, cases: [{ name, file, expected }] }（expected 形状同 cases）。收录：SIGLA_ADD_DEVICE_CASE=<云端目录> SIGLA_DEVICE_CASE_NAME=<名字> cargo test --test cloud_backup_vectors；秘密须是公开测试向量、密码 = 测试里的 PASSWORD。";

/// 收一套设备实封（只在显式要求时）：读 App 写出的云端目录，用 `PASSWORD` 解开密钥文件，逐个条目算 `expected` 后追加进
/// `deviceCases`。同名的一套先删再加。条目文件名以明文头为准排序，结果稳定。
fn add_device_case(dir: &str, name: &str) {
    let read = |file: &str| std::fs::read_to_string(std::path::Path::new(dir).join(file)).unwrap();
    let key_file = read("backup-keys.siglabackup");
    let unlocked = unlock_backup_keys(key_file.clone(), PASSWORD.to_owned(), None).unwrap();
    let mut files: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|file| file.ends_with(".siglabackup") && file != "backup-keys.siglabackup")
        .filter(|file| inspect_backup_entry(read(file)).is_ok())
        .collect();
    files.sort();
    let cases: Vec<Value> = files
        .iter()
        .map(|file| {
            let content = read(file);
            let expected = expected_of(&unlocked.open_entry(content.clone()).unwrap());
            json!({ "name": file, "file": content, "expected": expected })
        })
        .collect();
    let mut doc = fixture();
    let device = json!({ "name": name, "keyFile": { "password": PASSWORD, "file": key_file }, "cases": cases });
    let list = doc["deviceCases"].as_array_mut().unwrap();
    list.retain(|existing| existing["name"] != name);
    list.push(device);
    doc["deviceCasesNote"] = Value::from(DEVICE_CASES_NOTE);
    std::fs::write(FIXTURE, serde_json::to_string_pretty(&doc).unwrap() + "\n").unwrap();
}

fn pinned_keys(doc: &Value) -> BackupPublicKeys {
    let key = |name: &str| decode_hex(doc["keyFile"]["publicKeys"][name].as_str().unwrap());
    BackupPublicKeys { encryption_public_key: key("encryption"), signing_public_key: key("signing") }
}

#[test]
fn committed_backup_files_open_with_current_core() {
    if std::env::var_os("SIGLA_REGEN_CLOUD_BACKUP_VECTORS").is_some() {
        regenerate();
    }
    if let (Ok(dir), Ok(name)) = (std::env::var("SIGLA_ADD_DEVICE_CASE"), std::env::var("SIGLA_DEVICE_CASE_NAME")) {
        add_device_case(&dir, &name);
    }
    let doc = fixture();
    let pins = pinned_keys(&doc);
    let key_file = |section: &str| doc[section]["file"].as_str().unwrap().to_owned();
    let password = |section: &str| doc[section]["password"].as_str().unwrap().to_owned();

    // 原密钥文件与改密码后的密钥文件解出同一对公钥（= 钉住的那对）；条目对两者都打得开
    let original = unlock_backup_keys(key_file("keyFile"), password("keyFile"), Some(pins.clone())).unwrap();
    let rewrapped = unlock_backup_keys(key_file("rewrappedKeyFile"), password("rewrappedKeyFile"), Some(pins)).unwrap();
    for (section, wrong) in [("keyFile", WRONG_PASSWORD), ("rewrappedKeyFile", PASSWORD)] {
        let result = unlock_backup_keys(key_file(section), wrong.to_owned(), None).map(|_| ());
        assert!(matches!(result, Err(KeyVaultError::DecryptionFailed)), "{section}");
    }

    let cases = doc["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 4);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let file = case["file"].as_str().unwrap().to_owned();
        let info = inspect_backup_entry(file.clone()).unwrap();
        assert_eq!(info.vault_id, case["expected"]["vaultId"], "{name}");
        assert_eq!(info.sealed_at_ms, SEALED_AT_MS, "{name}");
        for unlocked in [&original, &rewrapped] {
            assert_eq!(expected_of(&unlocked.open_entry(file.clone()).unwrap()), case["expected"], "{name}");
        }
    }

    for case in doc["rejectedCases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let result = original.open_entry(case["file"].as_str().unwrap().to_owned());
        assert!(matches!(result, Err(KeyVaultError::DecryptionFailed)), "{name}");
    }
    // 设备实封：每套自带密钥文件 + 条目（App 封装的封装时间与名字是设备上的，逐字比对 expected）
    for device in doc["deviceCases"].as_array().unwrap() {
        let name = device["name"].as_str().unwrap();
        let unlocked = unlock_backup_keys(
            device["keyFile"]["file"].as_str().unwrap().to_owned(),
            device["keyFile"]["password"].as_str().unwrap().to_owned(),
            None,
        )
        .unwrap();
        for case in device["cases"].as_array().unwrap() {
            let opened = unlocked.open_entry(case["file"].as_str().unwrap().to_owned()).unwrap();
            assert_eq!(expected_of(&opened), case["expected"], "{name}/{}", case["name"]);
        }
    }
}

/// 向量里的秘密与 viem 对得上：恢复出的 seed 熵按元数据派生的地址 = viem 的地址，导入私钥 = viem 的私钥。
#[test]
fn restored_secrets_match_the_viem_vectors() {
    let doc = fixture();
    let case =
        |name: &str| doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap()["expected"].clone();
    let anvil = mnemonic_entropy_from_phrase(mnemonic_phrase("test ")).unwrap();
    assert_eq!(case("seed-secret")["secret"]["hex"], hex::encode_prefixed(anvil));
    assert_eq!(case("imported-key-secret")["secret"]["hex"], imported_private_key_hex());
    assert_eq!(case("seed-wallet-metadata")["metadata"]["vaultId"], case("seed-secret")["vaultId"]);
    assert_eq!(case("imported-key-wallet-metadata")["metadata"]["vaultId"], case("imported-key-secret")["vaultId"]);
}
