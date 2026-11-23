#!/usr/bin/env bash
# iOS：cargo 编 staticlib（device + simulator）→ UniFFI 出 Swift 绑定 → xcodebuild 打 xcframework。
# 产物（均 gitignored）：ios/generated/SiglaKeyVaultCore.swift、ios/SiglaKeyVaultCore.xcframework
# 用法：rust/scripts/build-ios.sh [debug|release]（默认 release）；环境变量 IOS_TARGETS 可收窄
#
# 平时不用手跑：ensure-ios.sh 按源码指纹判陈旧、陈旧才调本脚本——podspec 求值期（pod install）与每次 xcodebuild 的
# script phase 都走它（见 ios/SiglaKeyVault.podspec）。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=./env.sh
source scripts/env.sh
PROFILE="${1:-release}"
CARGO_FLAG=""; [ "$PROFILE" = "release" ] && CARGO_FLAG="--release"
LIB=libsigla_key_vault.a
IOS_DIR="$(pwd)/../ios"
GEN="$IOS_DIR/generated"
OUT="$IOS_DIR/SiglaKeyVaultCore.xcframework"
# 真机 arm64 + 模拟器 arm64 / x86_64。x86_64 模拟器不能省：EAS 的 simulator 构建（Release / ONLY_ACTIVE_ARCH=NO）
# 同时编 arm64 + x86_64，xcframework 缺 x86_64 片 ⇒ CocoaPods「Unable to find matching slice」不拷头文件，
# 生成的 Swift 绑定找不到 SiglaKeyVaultFFI 模块（SIGLA-1479 云端实测）。两个模拟器 target lipo 成一片。
DEFAULT_IOS_TARGETS="aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios"
IOS_TARGETS="${IOS_TARGETS:-$DEFAULT_IOS_TARGETS}"

for t in $IOS_TARGETS; do
  rustup target list --installed | grep -q "^$t$" || rustup target add "$t"
  cargo build $CARGO_FLAG --locked --lib --target "$t"
done

FIRST=$(echo $IOS_TARGETS | awk '{print $1}')
rm -rf "$GEN" && mkdir -p "$GEN"
# library mode：从 .a 读 uniffi 元数据生成 Swift + 头文件 + modulemap
cargo run $CARGO_FLAG --locked --bin uniffi-bindgen -- generate \
  --library "target/$FIRST/$PROFILE/$LIB" --language swift --out-dir "$GEN" --no-format
HEADERS="$GEN/headers"; mkdir -p "$HEADERS"
mv "$GEN"/*.h "$HEADERS/"
mv "$GEN"/*.modulemap "$HEADERS/module.modulemap"   # xcframework 要求叫 module.modulemap

# xcframework 每个平台只能一片：真机 target 各自成片，模拟器 target（*-ios-sim 与 x86_64-apple-ios）lipo 成一片
ARGS=()
SIM_LIBS=()
for t in $IOS_TARGETS; do
  case "$t" in
    *-ios-sim|x86_64-apple-ios) SIM_LIBS+=("target/$t/$PROFILE/$LIB") ;;
    *) ARGS+=(-library "target/$t/$PROFILE/$LIB" -headers "$HEADERS") ;;
  esac
done
if [ "${#SIM_LIBS[@]}" -gt 0 ]; then
  SIM_FAT="target/ios-simulator-universal/$PROFILE/$LIB"
  mkdir -p "$(dirname "$SIM_FAT")"
  lipo -create "${SIM_LIBS[@]}" -output "$SIM_FAT"
  ARGS+=(-library "$SIM_FAT" -headers "$HEADERS")
fi
rm -rf "$OUT"
xcodebuild -create-xcframework "${ARGS[@]}" -output "$OUT" >/dev/null
# 指纹最后写：中途失败不会留下「看着新鲜」的半成品。只有 podspec 用的那一档（release + 默认两片）才写——
# 手跑 debug 或收窄 target 的产物不能被 pod install 当成新鲜的拿去链接
if [ "$PROFILE" = "release" ] && [ "$IOS_TARGETS" = "$DEFAULT_IOS_TARGETS" ]; then
  scripts/fingerprint.sh > "$GEN/.fingerprint"
fi
echo "✓ $OUT"; ls "$OUT"; ls "$GEN"
