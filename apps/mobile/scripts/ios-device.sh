#!/usr/bin/env bash
# iOS 真机（USB/Wi-Fi 已配对的 iPhone）构建/安装/启动 Debug dev-client
#
# 与 ios-sim.sh 的区别：真机必须签名（自动签名 + -allowProvisioningUpdates），
# 产物落 ios/build/device（与模拟器 ios/build/ios 分开，互不覆盖），
# 深链给的是 Mac 的局域网 IP（手机连不到 localhost）。
#
# 用法：
#   pnpm ios:device              装现成真机产物 + 启动（改 JS/TS 无需重编时用）
#   pnpm ios:device build        重编 native + 装 + 启动（首次 / 动了 native 依赖/Podfile/app.json）
#   pnpm ios:device --clear      顺带清 metro 缓存重启
#
# 覆盖：DEVICE_UDID=<UDID>（多台真机时指定）· DEVELOPMENT_TEAM=<team>
#       METRO_HOST=<Mac 局域网 IP>（自动探测失败时）· METRO_PORT=<端口>
#
# 前提：手机已解锁、开了开发者模式、与 Mac 同一 Wi-Fi；Xcode 已登录该 team 的 Apple ID。
# 首装若提示「不受信任的开发者」：设置 → 通用 → VPN 与设备管理 里信任。
set -euo pipefail

SCHEME="SiglaMobile"
WORKSPACE="ios/SiglaMobile.xcworkspace"
DERIVED="ios/build/device"
APP_PATH="${DERIVED}/Build/Products/Debug-iphoneos/SiglaMobile.app"
TEAM="${DEVELOPMENT_TEAM:-724DYNL74A}"
CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# 默认 metro 端口：与 ios-sim.sh 同规则（主仓 8081；worktree 按路径哈希取 8100~8199）
if [ -n "${METRO_PORT:-}" ]; then
  :
elif [[ "${CHECKOUT_ROOT}" == */.worktrees/* ]]; then
  METRO_PORT=$((8100 + $(printf '%s' "${CHECKOUT_ROOT}" | cksum | cut -d' ' -f1) % 100))
else
  METRO_PORT=8081
fi
METRO_LOG="${TMPDIR:-/tmp}/sigla-metro-${METRO_PORT}.log"

BUILD=0
CLEAR=0
for arg in "$@"; do
  case "${arg}" in
    build) BUILD=1 ;;
    --clear) CLEAR=1 ;;
    *) echo "✗ 未知参数：${arg}（用 build / --clear）" >&2; exit 1 ;;
  esac
done

# shellcheck source=metro-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/metro-lib.sh"

# ── 目标真机 ──────────────────────────────────────────────────────────────
# DEVICE_UDID 显式指定优先；否则取第一台已配对、可用的物理 iPhone
if [ -z "${DEVICE_UDID:-}" ]; then
  DEVICES_JSON="$(mktemp)"
  trap 'rm -f "${DEVICES_JSON}"' EXIT
  xcrun devicectl list devices --json-output "${DEVICES_JSON}" >/dev/null 2>&1 || true
  DEVICE_UDID="$(node -e '
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const hit = (d.result?.devices ?? []).find((x) =>
      x.hardwareProperties?.reality === "physical" &&
      x.hardwareProperties?.platform === "iOS" &&
      x.connectionProperties?.pairingState === "paired");
    process.stdout.write(hit?.hardwareProperties?.udid ?? "");
  ' "${DEVICES_JSON}" 2>/dev/null || true)"
fi
if [ -z "${DEVICE_UDID}" ]; then
  echo "✗ 找不到已配对的 iPhone 真机。检查：USB/同网、已解锁、已信任此 Mac、开发者模式已开。" >&2
  xcrun devicectl list devices >&2 || true
  exit 1
fi
echo "› 目标真机：${DEVICE_UDID}"

# ── Mac 局域网 IP（手机经它连 metro）───────────────────────────────────────
METRO_HOST="${METRO_HOST:-$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)}"
if [ -z "${METRO_HOST}" ]; then
  echo "✗ 探测不到 Mac 局域网 IP，用 METRO_HOST=<IP> pnpm ios:device 指定" >&2
  exit 1
fi

# ── 可选：重编 native（真机 destination，自动签名）──────────────────────────
if [ "${BUILD}" = "1" ]; then
  echo "› xcodebuild 重编 native（真机，team ${TEAM}，自动签名）…"
  xcodebuild \
    -workspace "${WORKSPACE}" \
    -scheme "${SCHEME}" \
    -configuration Debug \
    -destination "id=${DEVICE_UDID}" \
    -derivedDataPath "${DERIVED}" \
    DEVELOPMENT_TEAM="${TEAM}" \
    CODE_SIGN_STYLE=Automatic \
    -allowProvisioningUpdates \
    build
fi

if [ ! -d "${APP_PATH}" ]; then
  echo "✗ 找不到真机产物：${APP_PATH}" >&2
  echo "  先跑 pnpm ios:device build 编一次。" >&2
  exit 1
fi

# App 身份随构建网络变（ADR-0303：testnet = pro.sigla.mobile.testnet / mainnet = pro.sigla.mobile），
# 从产物 Info.plist 读，不写死；dev-client 连 metro 的深链走 bundle id 同名 scheme（两网各自唯一）。
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "${APP_PATH}/Info.plist")"

ensure_metro

echo "› 安装 ${APP_PATH}"
xcrun devicectl device install app --device "${DEVICE_UDID}" "${APP_PATH}" >/dev/null

# 深链带 metro URL 启动（同 ios-sim.sh：冷启不带 URL 的 dev-client 不知道连哪）
echo "› 启动 ${BUNDLE_ID} → 深链连 metro ${METRO_HOST}:${METRO_PORT}"
xcrun devicectl device process launch --device "${DEVICE_UDID}" --terminate-existing \
  --payload-url "${BUNDLE_ID}://expo-development-client/?url=http%3A%2F%2F${METRO_HOST}%3A${METRO_PORT}" \
  "${BUNDLE_ID}" >/dev/null

echo "✓ 完成。摇一摇开开发菜单可 reload；改「看着没生效」→ 重跑加 --clear。"
