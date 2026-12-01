//! 用 Zig 0.16 从锁定的 Ghostty 提交和只读搜索扩展编出 libghostty-vt 静态库。
//!
//! 构建参数照搬 herdr-core `crates/ghostty-vt/build.rs`（Apache-2.0），保证 Host 与 core 用同一份 VT 内核：
//! `-Demit-lib-vt -Doptimize=ReleaseFast -Dcpu=baseline`。
//!
//! 源码目录由 `GHOSTTY_SRC` 给出（`scripts/toolchain.ts` 按 `ghostty.json` 下载并校验后写入
//! `.sigo-ghostty-commit` 标记，再把扩展应用于本检出的构建目录）。

use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let manifest = PathBuf::from(env("CARGO_MANIFEST_DIR"));
    let pin_path = manifest.join("../../ghostty.json");
    println!("cargo:rerun-if-changed={}", pin_path.display());
    let pin = std::fs::read_to_string(&pin_path).expect("缺少 packages/terminal-host/ghostty.json");
    let commit = json_string(&pin, "commit").expect("ghostty.json 缺少 commit");
    let search_extension =
        json_string(&pin, "searchExtensionSha256").expect("ghostty.json 缺少搜索扩展摘要");
    println!("cargo:rustc-env=GHOSTTY_COMMIT={commit}");
    println!("cargo:rustc-env=GHOSTTY_SEARCH_EXTENSION_SHA256={search_extension}");

    println!("cargo:rerun-if-env-changed=GHOSTTY_SRC");
    println!("cargo:rerun-if-env-changed=ZIG");
    let src = PathBuf::from(std::env::var("GHOSTTY_SRC").unwrap_or_else(|_| {
        panic!(
            "未设置 GHOSTTY_SRC：经 `pnpm --filter @sigo/terminal-host build` 或 `rust:check` 构建，\
             它们会先下载锁定的 Ghostty 源码"
        )
    }));
    let marker = std::fs::read_to_string(src.join(".sigo-ghostty-commit")).unwrap_or_default();
    assert_eq!(
        marker.trim(),
        commit,
        "GHOSTTY_SRC={} 不是锁定的 Ghostty 提交 {commit}",
        src.display()
    );
    let extension_marker = src.join(".sigo-search-extension-sha256");
    println!("cargo:rerun-if-changed={}", extension_marker.display());
    let applied = std::fs::read_to_string(extension_marker).unwrap_or_default();
    assert_eq!(
        applied.trim(),
        search_extension,
        "Ghostty 源码的搜索扩展与锁定值不符"
    );
    for path in ["src", "build.zig", "build.zig.zon", "include"] {
        println!("cargo:rerun-if-changed={}", src.join(path).display());
    }
    let zon = std::fs::read_to_string(src.join("build.zig.zon")).expect("读不到 build.zig.zon");
    let version = zon
        .lines()
        .find_map(|line| {
            let (key, value) = line.split_once('=')?;
            (key.trim() == ".version").then_some(value.trim())
        })
        .and_then(|value| value.strip_prefix('"')?.split_once('"'))
        .map(|(version, _)| version)
        .filter(|version| !version.is_empty())
        .expect("build.zig.zon 缺少 .version");
    println!("cargo:rustc-env=GHOSTTY_VERSION={version}");

    let out = PathBuf::from(env("OUT_DIR"));
    let target = env("TARGET");
    let host = env("HOST");
    let windows = target.contains("windows");
    let zig = PathBuf::from(std::env::var("ZIG").unwrap_or_else(|_| "zig".into()));
    let mut build = Command::new(&zig);
    // 基线 CPU：预编译包会拷到别的机器上，不能用本机 CPU 的扩展指令。
    build.current_dir(&src).args([
        "build",
        "-Demit-lib-vt",
        "-Doptimize=ReleaseFast",
        "-Dcpu=baseline",
    ]);
    // 只链静态库；只装了 Command Line Tools 时 xcodebuild 存在但会失败。
    if target.contains("apple") {
        build.arg("-Demit-xcframework=false");
    }
    if target != host || windows {
        build.arg(format!("-Dtarget={}", zig_target(&target)));
    }
    let status = build
        .arg("--prefix")
        .arg(out.join("zig-out"))
        .arg("--cache-dir")
        .arg(out.join("zig-cache"))
        .status()
        .unwrap_or_else(|error| panic!("无法运行 {zig:?}（需要 Zig 0.16，或设置 ZIG）：{error}"));
    assert!(status.success(), "Zig 编译 libghostty-vt 失败：{status}");

    // 搜索路径里只放静态库，免得链接器挑到动态库。
    let lib = out.join("lib");
    std::fs::create_dir_all(&lib).expect("无法创建 lib 目录");
    let name = if windows {
        "ghostty-vt-static.lib"
    } else {
        "libghostty-vt.a"
    };
    copy(&out.join("zig-out/lib").join(name), &lib.join(name));
    println!("cargo:rustc-link-search=native={}", lib.display());
    println!(
        "cargo:rustc-link-lib=static={}",
        if windows {
            "ghostty-vt-static"
        } else {
            "ghostty-vt"
        }
    );
}

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("cargo 没有提供 {name}"))
}

fn copy(from: &Path, to: &Path) {
    std::fs::copy(from, to)
        .unwrap_or_else(|error| panic!("无法复制 {} → {}：{error}", from.display(), to.display()));
}

/// 从扁平 JSON 里取一个字符串字段（`ghostty.json` 只有几个字符串字段，不为此引入 serde）。
fn json_string(json: &str, key: &str) -> Option<String> {
    let rest = &json[json.find(&format!("\"{key}\""))? + key.len() + 2..];
    let rest = &rest[rest.find(':')? + 1..];
    let rest = &rest[rest.find('"')? + 1..];
    Some(rest[..rest.find('"')?].to_owned())
}

/// Cargo 目标三元组换成 Zig 的写法：`x86_64-unknown-linux-gnu` → `x86_64-linux-gnu`，
/// `aarch64-apple-darwin` → `aarch64-macos`，`x86_64-pc-windows-msvc` → `x86_64-windows-msvc`。
fn zig_target(triple: &str) -> String {
    let arch = triple.split('-').next().unwrap_or("native");
    let os = if triple.contains("apple") {
        "macos"
    } else if triple.contains("windows") {
        "windows"
    } else {
        "linux"
    };
    let abi = ["musl", "gnu", "msvc"]
        .into_iter()
        .find(|abi| triple.ends_with(abi));
    abi.map_or(format!("{arch}-{os}"), |abi| format!("{arch}-{os}-{abi}"))
}
