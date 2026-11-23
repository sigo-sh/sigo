#![allow(clippy::unwrap_used)]
//! 泄漏路径闸（AC）：crate 源码里不许出现任何能把内存内容送出进程的输出宏 / 日志门。
//! 与 Cargo.toml `[lints.clippy]` 的 print_stdout / print_stderr / dbg_macro = deny 双保险：
//! clippy 管编译期，这里管「有人加了 log / tracing 依赖」这类 clippy 不认的出口。

use std::fs;
use std::path::Path;

const FORBIDDEN: &[&str] = &[
    "println!",
    "eprintln!",
    "print!(",
    "eprint!(",
    "dbg!(",
    "log::",
    "tracing::",
    "std::io::stdout",
    "std::io::stderr",
];

fn rust_sources(dir: &Path, out: &mut Vec<(String, String)>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_sources(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push((path.display().to_string(), fs::read_to_string(&path).unwrap()));
        }
    }
}

#[test]
fn no_output_macros_in_crate_sources() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut sources = Vec::new();
    rust_sources(&root.join("src"), &mut sources);
    assert!(sources.len() >= 8, "扫到的源文件太少，路径不对？");

    let hits: Vec<String> = sources
        .iter()
        .flat_map(|(file, text)| {
            text.lines().enumerate().filter_map(move |(i, line)| {
                FORBIDDEN.iter().find(|token| line.contains(**token)).map(|token| format!("{file}:{} `{token}`", i + 1))
            })
        })
        .collect();
    assert!(hits.is_empty(), "泄漏路径命中：\n{}", hits.join("\n"));
}

#[test]
fn no_logging_crates_in_dependency_manifest() {
    let manifest = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml")).unwrap();
    for name in ["log", "tracing", "env_logger", "oslog", "android_logger"] {
        let declared = manifest.lines().any(|line| line.trim_start().starts_with(&format!("{name} =")));
        assert!(!declared, "Cargo.toml 直接依赖了日志 crate `{name}`");
    }
}

/// 一个导出函数的名字 + 规范化的参数表（`name: Type, …`，空白压成单空格）。
fn exported_signatures(source: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut lines = source.lines().peekable();
    let mut in_exported_impl = false;
    let mut depth = 0i32;
    while let Some(line) = lines.next() {
        let trimmed = line.trim();
        let after_attribute = trimmed == "#[uniffi::export]";
        if after_attribute && lines.peek().is_some_and(|next| next.trim_start().starts_with("impl ")) {
            in_exported_impl = true;
            depth = 0;
            continue;
        }
        if in_exported_impl {
            depth +=
                i32::try_from(line.matches('{').count()).unwrap() - i32::try_from(line.matches('}').count()).unwrap();
            if depth < 0 {
                in_exported_impl = false;
                continue;
            }
        }
        let next_is_fn = after_attribute && lines.peek().is_some_and(|next| next.trim_start().starts_with("pub fn "));
        let method = in_exported_impl && trimmed.starts_with("pub fn ");
        if !next_is_fn && !method {
            continue;
        }
        let mut signature = if method { trimmed.to_owned() } else { lines.next().unwrap().trim().to_owned() };
        while !signature.contains(')') {
            signature.push(' ');
            signature.push_str(lines.next().unwrap().trim());
        }
        let name = signature["pub fn ".len()..signature.find('(').unwrap()].to_owned();
        let params = &signature[signature.find('(').unwrap() + 1..signature.find(')').unwrap()];
        let params = params.split_whitespace().collect::<Vec<_>>().join(" ").trim_end_matches(',').to_owned();
        out.push((name, params));
    }
    out
}

/// 非对称云备份（ADR-0183 / SIGLA-1542）：FFI 上没有「封装 / 签名任意内容」的入口。
/// - 备份相关出口逐个钉死参数表：秘密只能是 `BackupSecret`（核心校验熵 / 私钥形状并自算 `vaultId`），元数据是
///   有界结构化记录；没有收 `Vec<u8>` / `String` 负载去封或签的入口。新增 / 改动出口 = 有意为之，先改这张表并说明理由。
/// - 签名私钥（Ed25519）只在 `backup_entry` 的私有 `seal` 里签一次「明文头 ‖ enc ‖ 密文」，不出现在任何别的调用点。
#[test]
fn backup_ffi_cannot_seal_or_sign_arbitrary_content() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    // 备份模块里的出口全部计入（含 `UnlockedBackupKeys` 的方法）；lib.rs 里按名字 / 参数挑出备份相关的
    let mut backup_exports = Vec::new();
    for file in ["backup_keys.rs", "backup_entry.rs"] {
        backup_exports.extend(exported_signatures(&fs::read_to_string(src.join(file)).unwrap()));
    }
    let lib_exports: Vec<(String, String)> = exported_signatures(&fs::read_to_string(src.join("lib.rs")).unwrap())
        .into_iter()
        .filter(|(name, params)| {
            ["backup", "entry", "key_file"].iter().any(|word| name.contains(word))
                || params.contains("signing_key_blob")
                || params.contains("encryption_public_key")
        })
        .filter(|(name, _)| name != "assess_backup_password")
        .collect();
    backup_exports.extend(lib_exports);
    let expected: Vec<(&str, &str)> = vec![
        ("create_backup_keys", "password: String"),
        ("unlock_backup_keys", "key_file_json: String, password: String, pinned: Option<BackupPublicKeys>"),
        ("seal_backup_secret", "secret: BackupSecret, encryption_public_key: Vec<u8>, signing_key_blob: Vec<u8>"),
        (
            "seal_backup_wallet_metadata",
            "metadata: BackupWalletMetadata, encryption_public_key: Vec<u8>, signing_key_blob: Vec<u8>",
        ),
        ("inspect_backup_entry", "file_json: String"),
        ("public_keys", "&self"),
        ("signing_key_blob", "&self"),
        ("rewrap_key_file", "&self, new_password: String"),
        ("open_entry", "&self, file_json: String"),
    ];
    let mut actual: Vec<(&str, &str)> = backup_exports.iter().map(|(n, p)| (n.as_str(), p.as_str())).collect();
    let mut expected = expected;
    actual.sort_unstable();
    expected.sort_unstable();
    assert_eq!(actual, expected, "备份 FFI 出口变了：确认没有引入「封 / 签任意内容」的入口后再改这张表");

    // 签名只在一处：`backup_entry::seal`（私有），签的是它自己拼出的消息
    let entry = fs::read_to_string(src.join("backup_entry.rs")).unwrap();
    let production = entry.split("#[cfg(test)]").next().unwrap();
    assert_eq!(production.matches(".sign(").count(), 1);
    assert!(production.contains("\nfn seal(") && !production.contains("pub fn seal("));
    let seal_body = production.split("\nfn seal(").nth(1).unwrap().split("\n}\n").next().unwrap();
    assert!(seal_body.contains("signing_key.sign(&signed_message(&header, &enc, &ciphertext))"), "{seal_body}");
    for (file, text) in rust_sources_in(&src) {
        if !file.ends_with("backup_entry.rs") {
            let imports_signer =
                text.lines().any(|line| line.starts_with("use ed25519_dalek") && line.contains("Signer"));
            assert!(!imports_signer, "{file}: Ed25519 签名出现在 backup_entry 之外");
        }
    }
}

fn rust_sources_in(dir: &Path) -> Vec<(String, String)> {
    let mut out = Vec::new();
    rust_sources(dir, &mut out);
    out
}
