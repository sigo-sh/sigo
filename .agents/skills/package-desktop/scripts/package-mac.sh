#!/usr/bin/env bash
# 本地出 macOS 桌面包：渲染层 → electron-builder（universal dmg + zip）→ 验签。
#
# 用法：package-mac.sh <testnet|mainnet> [signed|unsigned]   （默认 signed）
# 可选 env：SIGLA_DESKTOP_VERSION=x.y.z（不带预发布后缀；不设沿用 apps/desktop/package.json）
#          SIGLA_PUBLIC_SENTRY_PROBE=1（启动 3s 后渲染层与 main 各报一条探针错误，验 Sentry 链路；只用于验证包）
# Sentry（ADR-0317，SIG-58）：DSN 缺省读 ~/.sigla/sentry/dsn.json 的 `sigla-desktop`，auth token 缺省读
# ~/.sigla/sentry/auth-token（有 token 才上传 source map，org 缺省 `sigla`）。都只按变量传、不打印。
set -euo pipefail

NETWORK="${1:?参数必填：testnet | mainnet}"
MODE="${2:-signed}"
case "$NETWORK" in testnet | mainnet) ;; *) echo "NETWORK 只能 testnet / mainnet" >&2; exit 1 ;; esac
case "$MODE" in signed | unsigned) ;; *) echo "第二参数只能 signed / unsigned" >&2; exit 1 ;; esac

ROOT=$(git rev-parse --show-toplevel)
DIR="${SIGLA_DESKTOP_SIGNING_DIR:-$HOME/.sigla/desktop-signing}"
export NETWORK

# build-desktop.mjs 缺省连 testnet API；mainnet 必须显式给，否则主网 App 连到 testnet 后端。
if [ "$NETWORK" = mainnet ]; then
  export SIGLA_PUBLIC_API_BASE_URL=https://api.sigla.pro
else
  export SIGLA_PUBLIC_API_BASE_URL=https://api.testnet.sigla.pro
fi

SENTRY_DIR="$HOME/.sigla/sentry"
if [ -z "${SIGLA_PUBLIC_SENTRY_DSN:-}" ] && [ -f "$SENTRY_DIR/dsn.json" ]; then
  SIGLA_PUBLIC_SENTRY_DSN=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["sigla-desktop"] ?? "")' "$SENTRY_DIR/dsn.json")
fi
export SIGLA_PUBLIC_SENTRY_DSN="${SIGLA_PUBLIC_SENTRY_DSN:-}"
if [ -z "${SENTRY_AUTH_TOKEN:-}" ] && [ -s "$SENTRY_DIR/auth-token" ]; then
  SENTRY_AUTH_TOKEN=$(tr -d '[:space:]' < "$SENTRY_DIR/auth-token")
fi
if [ -n "${SENTRY_AUTH_TOKEN:-}" ]; then
  export SENTRY_AUTH_TOKEN SENTRY_ORG="${SENTRY_ORG:-sigla}"
fi
[ -n "$SIGLA_PUBLIC_SENTRY_DSN" ] && echo "== Sentry DSN：已配置" || echo "== Sentry DSN：未配置（包内不上报）"
[ -n "${SENTRY_AUTH_TOKEN:-}" ] && echo "== Sentry source map：上传" || echo "== Sentry source map：不上传（无 token）"
export SIGLA_RELEASE_SHA="${SIGLA_RELEASE_SHA:-$(git rev-parse --short=12 HEAD)}"

if [ "$MODE" = signed ]; then
  [ -f "$DIR/signing.env" ] || { echo "缺 $DIR/signing.env：先跑 make-p12.sh（见 SKILL.md 一次性 setup）" >&2; exit 1; }
  # shellcheck disable=SC1091
  . "$DIR/signing.env"
  export SIGLA_DESKTOP_SIGN=1
  export CSC_LINK="$DIR/developer-id.p12"
  export CSC_KEY_PASSWORD
  CSC_KEY_PASSWORD=$(security find-generic-password -s sigla-desktop-csc -w)
  export APPLE_API_KEY="$DIR/AuthKey_$APPLE_API_KEY_ID.p8"
  export APPLE_API_KEY_ID APPLE_API_ISSUER
  for f in "$CSC_LINK" "$APPLE_API_KEY"; do [ -f "$f" ] || { echo "缺 $f" >&2; exit 1; }; done
fi

cd "$ROOT"
pnpm -F web build:desktop
rm -rf apps/desktop/dist
pnpm -F desktop package --mac --publish never

APP=$(find apps/desktop/dist/mac-universal -maxdepth 1 -name '*.app' | head -n 1)
echo "== 产物"
ls -lh apps/desktop/dist/*.dmg apps/desktop/dist/*.zip
lipo -archs "$APP/Contents/MacOS/$(basename "$APP" .app)"

if [ "$MODE" = signed ]; then
  # 与 CI desktop-release.yml「Verify (Gatekeeper)」同三条。
  echo "== 验签"
  codesign --verify --deep --strict --verbose=2 "$APP"
  xcrun stapler validate "$APP"
  spctl --assess --type execute -vv "$APP"
  codesign -dv "$APP" 2>&1 | grep -E 'Authority=Developer ID|TeamIdentifier'
fi
