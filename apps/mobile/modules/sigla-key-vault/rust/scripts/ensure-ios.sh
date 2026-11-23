#!/usr/bin/env bash
# iOS 产物新鲜度闸：fingerprint.sh 输出 ≠ ios/generated/.fingerprint（或 xcframework 缺失）⇒ 跑 build-ios.sh release；
# 一致 ⇒ no-op 早退。「是否陈旧」只有这一个判据，两个调用方共用：
#   - ios/SiglaKeyVault.podspec 求值期（pod install / prebuild）：vendored_frameworks / source_files 的 glob 要求产物先在；
#   - 同一 podspec 的 script_phase（每次 xcodebuild）：改了 src/*.rs 不跑 pod install 也会重编（SIGLA-1495，与 gradle buildRustCore 同构）。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
START=$(date +%s)
IOS_DIR="$(pwd)/../ios"
current="$(bash scripts/fingerprint.sh)"
built="$(cat "$IOS_DIR/generated/.fingerprint" 2>/dev/null || true)"
if [ -n "$current" ] && [ "$current" = "$built" ] && [ -d "$IOS_DIR/SiglaKeyVaultCore.xcframework" ]; then
  echo "› [SiglaKeyVault] Rust 核心指纹一致（${current:0:12}），跳过编译（$(( $(date +%s) - START ))s）"
  exit 0
fi
echo "› [SiglaKeyVault] Rust 核心产物陈旧或缺失（指纹 ${current:0:12} ≠ 已存 ${built:0:12}），执行 build-ios.sh release"
bash scripts/build-ios.sh release
echo "› [SiglaKeyVault] 重编完成，用时 $(( $(date +%s) - START ))s"
