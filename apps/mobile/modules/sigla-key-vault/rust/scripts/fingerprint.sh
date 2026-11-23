#!/usr/bin/env bash
# Rust 核心源码指纹：决定原生产物（xcframework / Swift 绑定）是否陈旧。
# 输入 = 影响产物的全部入库文件（源码、锁文件、bindgen 配置、构建脚本自身）；tests / fixtures 不影响产物，不计入。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
{
  find src -type f -name '*.rs'
  printf '%s\n' rust-toolchain.toml Cargo.toml Cargo.lock uniffi.toml uniffi-bindgen.rs scripts/build-ios.sh scripts/build-android.sh scripts/env.sh
} | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | cut -d' ' -f1
