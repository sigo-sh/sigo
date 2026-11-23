#!/usr/bin/env bash
# EAS Build `eas-build-pre-install` 钩子（apps/mobile/package.json 挂载）：只装 Rust 工具链，不编译。
# 编译由各平台自己的构建入口在需要时触发、本地与云端同一条路：
#   - iOS：ios/SiglaKeyVault.podspec 在 pod install（EAS 第 ⑩ 步）求值期经 ensure-ios.sh 按源码指纹调 build-ios.sh
#     （xcodebuild 的 script phase 再判一次，此时指纹已一致，no-op）；
#   - Android：android/build.gradle 的 buildRustCore 挂在 preBuild 前。
# 时机依据：docs.expo.dev/build-reference/ios-builds（pre-install 先于 pod install）、
#          docs.expo.dev/build-reference/android-builds（gradle 在 install 之后）。
# 镜像事实：iOS / Android 镜像都不预装 Rust（docs.expo.dev/build-reference/infrastructure），Android 镜像预装 NDK。
# 不用 eas.json cache.paths 缓存工具链（SIGLA-1479 云端实测）：EAS 的 RESTORE_CACHE 在本钩子**之后**才执行，
# 钩子跑时 cache 还没回来；恢复时又把刚装好的目录覆盖，rustup 清单与文件冲突（"detected conflict"）导致 pod install 失败。
# 现装只要 iOS ~10s / Android ~43s（含 cargo-ndk 源码编 ~26s），cache 下载 + 上传本身就 ~27s，收益为零。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
START=$(date +%s)
# shellcheck source=./env.sh
BKV_SKIP_CARGO_CHECK=1 source scripts/env.sh

# rustup 钉版本 + sha256（SIGLA-1495，审计包 L-14 ①）：不走 `curl https://sh.rustup.rs | sh`（无版本、无校验），
# 直接下固定版本的 rustup-init，与脚本里写死的哈希比对，不一致即失败。版本登记在 dependency-admissions.jsonc 的 rustup 条目。
# 哈希来源 = 官方同目录的 .sha256：https://static.rust-lang.org/rustup/archive/<版本>/<triple>/rustup-init.sha256
# （2026-10-18 取，并下载本体复算一致）。升版本：改 RUSTUP_VERSION + 两个哈希 + admissions 条目。
# triple 只认 EAS 两种机器（docs.expo.dev/build-reference/infrastructure）：iOS = Apple Silicon macOS、Android = x86_64 Ubuntu；
# 其它机器直接失败，不退回 curl | sh。
RUSTUP_VERSION="1.29.1"
if [ -x "$CARGO_HOME/bin/rustup" ]; then
  echo "› rustup 已在：$CARGO_HOME"
else
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      RUSTUP_TRIPLE=aarch64-apple-darwin
      RUSTUP_SHA256=ec1b9233e7f72990ecd8e62063fa7f6c3dfc2bec8e97f88bff165f9100ac696a
      ;;
    Linux-x86_64)
      RUSTUP_TRIPLE=x86_64-unknown-linux-gnu
      RUSTUP_SHA256=dda7234360b7f578ca8b0ddcb80145646fa61a67c1720a5abc7051b35c9fcb71
      ;;
    *)
      echo "✗ 未登记 rustup-init 哈希的机器：$(uname -s)-$(uname -m)（只认 EAS 的 Darwin-arm64 / Linux-x86_64）" >&2
      exit 1
      ;;
  esac
  echo "› 安装 rustup ${RUSTUP_VERSION}（${RUSTUP_TRIPLE}）→ $CARGO_HOME"
  RUSTUP_INIT="$(mktemp -d)/rustup-init"
  curl --proto '=https' --tlsv1.2 -sSfo "$RUSTUP_INIT" \
    "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${RUSTUP_TRIPLE}/rustup-init"
  if command -v sha256sum >/dev/null; then
    ACTUAL_SHA256="$(sha256sum "$RUSTUP_INIT" | cut -d' ' -f1)"
  else
    ACTUAL_SHA256="$(shasum -a 256 "$RUSTUP_INIT" | cut -d' ' -f1)"
  fi
  if [ "$ACTUAL_SHA256" != "$RUSTUP_SHA256" ]; then
    echo "✗ rustup-init sha256 不符：期望 ${RUSTUP_SHA256}，实得 ${ACTUAL_SHA256}" >&2
    exit 1
  fi
  echo "› rustup-init sha256 校验通过（${ACTUAL_SHA256}）"
  chmod +x "$RUSTUP_INIT"
  "$RUSTUP_INIT" -y --no-modify-path --profile minimal --default-toolchain none
fi
# 关掉自更新：否则下面的 toolchain install 会检查并把 rustup 自己升到最新版，绕过上面钉的版本 + 哈希
rustup set auto-self-update disable
# 无参 = 装 rust-toolchain.toml 钉的版本（与本机同一个），cache 命中时秒过
rustup toolchain install

case "${EAS_BUILD_PLATFORM:-}" in
  ios)
    rustup target add aarch64-apple-ios aarch64-apple-ios-sim
    ;;
  android)
    rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
    # 只认钉住的版本：PATH 上已有别的版本也要装回 4.1.2（ADR-0126 登记）
    [ "$(cargo ndk --version 2>/dev/null)" = "cargo-ndk 4.1.2" ] || cargo install cargo-ndk --version 4.1.2 --locked --force
    ;;
  *)
    echo "✗ EAS_BUILD_PLATFORM 未设置：本脚本只给 EAS 用，本机按 rust/README.md 装工具链" >&2
    exit 1
    ;;
esac
rustc --version
echo "› Rust 工具链就绪，用时 $(( $(date +%s) - START ))s"
