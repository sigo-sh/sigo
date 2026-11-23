#!/usr/bin/env bash
# Android：cargo-ndk 编 cdylib（默认四个 ABI，与 RN 默认 reactNativeArchitectures 对齐）→ jniLibs；UniFFI 出 Kotlin 绑定。
# 产物（均 gitignored）：android/src/main/jniLibs/<abi>/libsigla_key_vault.so、
#                       android/src/main/java/pro/sigla/keyvault/core/sigla_key_vault.kt
# 用法：rust/scripts/build-android.sh [debug|release]；NDK 必须是下面钉的 NDK_VERSION（见该处注释）
#
# 平时不用手跑：android/build.gradle 的 buildRustCore 任务挂在 preBuild 前，按输入文件判 up-to-date。
# ANDROID_ABIS 可收窄（gradle 把 -PreactNativeArchitectures 透传进来，`expo run:android --active-arch-only` 只编一个）。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=./env.sh
source scripts/env.sh
PROFILE="${1:-release}"
CARGO_FLAG=""; [ "$PROFILE" = "release" ] && CARGO_FLAG="--release"
ANDROID_DIR="$(pwd)/../android"
JNI="$ANDROID_DIR/src/main/jniLibs"
KT_OUT="$ANDROID_DIR/src/main/java"
# 漏编任一 ABI ⇒ 该 ABI 的 APK 有 JNA 的 libjnidispatch.so 却没有 libsigla_key_vault.so，Native.register 当场崩（spike FINDINGS §4 ④）
ABIS="${ANDROID_ABIS:-arm64-v8a armeabi-v7a x86_64 x86}"
ABIS="${ABIS//,/ }"

# NDK 钉死（SIGLA-1495）：与 android/build.gradle 的 pinnedNdkVersion 同一个字面量（= RN 的 ndkVersion，gradle 配置期断言），
# 两处由 apps/mobile/dependency-admissions.jsonc 的 android-ndk 条目守一致。gradle 调用时 ANDROID_NDK_HOME = AGP 解析出的目录；
# 手跑时取 ANDROID_NDK_HOME / ANDROID_NDK_ROOT，都没设就取 $SDK/ndk/<钉的版本>——不再 `sort -V` 猜最新。拿到的不是钉的版本一律失败。
NDK_VERSION="27.1.12297006"
if [ -z "${ANDROID_NDK_HOME:-}" ] && [ -n "${ANDROID_NDK_ROOT:-}" ]; then
  export ANDROID_NDK_HOME="$ANDROID_NDK_ROOT"
fi
if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
  export ANDROID_NDK_HOME="$SDK/ndk/$NDK_VERSION"
fi
NDK_REVISION="$(sed -n 's/^Pkg\.Revision *= *//p' "$ANDROID_NDK_HOME/source.properties" 2>/dev/null | tr -d '[:space:]' || true)"
if [ "$NDK_REVISION" != "$NDK_VERSION" ]; then
  echo "✗ NDK 版本不符：要 ${NDK_VERSION}，${ANDROID_NDK_HOME} 是「${NDK_REVISION:-读不到 source.properties}」" >&2
  echo "  装钉的版本：sdkmanager \"ndk;$NDK_VERSION\"（或改 ANDROID_NDK_HOME 指向它）" >&2
  exit 1
fi
echo "› NDK: $NDK_VERSION ($ANDROID_NDK_HOME)"
# cargo 的增量指纹不含 NDK：换了 NDK（linker / clang 路径变）也不重链，旧 NDK 链出的 .so 会原样留用（SIGLA-1495 实测：
# 钉版本后首次构建 0.59s 完成，.so 的 .comment 仍是 r28 的 clang 19）。NDK 版本变了就清掉 Android target 的产物。
NDK_STAMP="target/.android-ndk-version"
if [ "$(cat "$NDK_STAMP" 2>/dev/null || true)" != "$NDK_VERSION" ]; then
  echo "› NDK 与上次构建不同，清 Android target 产物"
  rm -rf target/*-linux-android target/*-linux-androideabi
  mkdir -p target && echo "$NDK_VERSION" > "$NDK_STAMP"
fi
# 只认钉住的版本：PATH 上已有别的版本也要装回 4.1.2（ADR-0126 登记）
[ "$(cargo ndk --version 2>/dev/null)" = "cargo-ndk 4.1.2" ] || cargo install cargo-ndk --version 4.1.2 --locked --force
for abi in $ABIS; do
  case "$abi" in
    arm64-v8a) t=aarch64-linux-android ;;
    armeabi-v7a) t=armv7-linux-androideabi ;;
    x86_64) t=x86_64-linux-android ;;
    x86) t=i686-linux-android ;;
    *) echo "unsupported abi $abi" >&2; exit 1 ;;
  esac
  rustup target list --installed | grep -q "^$t$" || rustup target add "$t"
done

TARGET_ARGS=()
for abi in $ABIS; do TARGET_ARGS+=(-t "$abi"); done
rm -rf "$JNI"
# minSdk 24 与 apps/mobile 对齐（Expo SDK 57 默认）
cargo ndk "${TARGET_ARGS[@]}" -P 24 -o "$JNI" build $CARGO_FLAG --locked --lib

# Kotlin 绑定：library mode 读 host 侧 staticlib（元数据与 target 无关）。不用 cdylib：release 的 strip = true
# 在 Linux 宿主（EAS Android 镜像）会把 .so 里的 UniFFI 元数据符号一起剥掉（"No UniFFI metadata found"），
# macOS 的 .dylib 恰好不受影响所以本机测不出来；strip 不作用于 .a，iOS 侧同样读 .a。
cargo build $CARGO_FLAG --locked --lib
HOST_LIB="target/$PROFILE/libsigla_key_vault.a"
rm -rf "$KT_OUT/pro/sigla/keyvault/core"
cargo run $CARGO_FLAG --locked --bin uniffi-bindgen -- generate \
  --library "$HOST_LIB" --language kotlin --out-dir "$KT_OUT" --no-format
echo "✓ jniLibs:"; find "$JNI" -name '*.so' -exec ls -la {} \;
echo "✓ kotlin:"; find "$KT_OUT/pro/sigla/keyvault/core" -type f
