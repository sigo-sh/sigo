#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

version=${1:?请提供版本号，例如 0.1.0}
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ || "$version" == 0.0.0 ]]; then
  echo "请提供有效的三段式版本号，例如 0.1.0。" >&2
  exit 1
fi

case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) echo "当前机器的架构无法用于 macOS 打包。" >&2; exit 1 ;;
esac

native="../../packages/terminal-host/dist/native/darwin-$arch/terminal-host.node"
if [[ ! -s "$native" || ! -s ../web/dist/index.html ]]; then
  echo "缺少终端 Host 或 Web 构建产物，请先使用 Zig 和 Rust 构建桌面依赖。" >&2
  exit 1
fi
lipo "$native" -verify_arch "$(uname -m)"

options=()
case "${SIGO_DESKTOP_SIGNED:-false}" in
  true)
    : "${CSC_LINK:?缺少 Developer ID Application 证书}"
    : "${CSC_KEY_PASSWORD:?缺少证书密码}"
    : "${APPLE_API_KEY:?缺少 App Store Connect API 私钥文件路径}"
    : "${APPLE_API_KEY_ID:?缺少 App Store Connect Key ID}"
    : "${APPLE_API_ISSUER:?缺少 App Store Connect Issuer ID}"
    options+=(-c.forceCodeSigning=true -c.dmg.sign=true)
    ;;
  false)
    export CSC_IDENTITY_AUTO_DISCOVERY=false
    unset CSC_LINK CSC_NAME CSC_KEY_PASSWORD
    options+=(-c.mac.identity=- -c.mac.notarize=false -c.mac.hardenedRuntime=false)
    ;;
  *) echo "SIGO_DESKTOP_SIGNED 必须是 true 或 false。" >&2; exit 1 ;;
esac

# electron-builder 26 的 pnpm 列表收集会漏掉重复 workspace 链接的子依赖。
# 使用打包器自带的文件系统遍历，从锁定安装的 node_modules 读取完整生产依赖树。
npm_config_user_agent=traversal ./node_modules/.bin/electron-builder --mac "--$arch" --publish never \
  "-c.extraMetadata.version=$version" "${options[@]}"

if [[ "${SIGO_DESKTOP_SIGNED:-false}" == true ]]; then
  dmg="../../.scratch/desktop-package/Sigo-$version-mac-$arch.dmg"
  xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY" \
    --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait
  xcrun stapler staple "$dmg"
fi
