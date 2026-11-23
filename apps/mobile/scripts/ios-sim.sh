#!/usr/bin/env bash
# iOS 模拟器构建/安装/启动 —— 绕开 Expo 54 + Xcode 26 的 devicectl 误判
#
# 背景：`expo run:ios` 内部走 devicectl，在本环境会把模拟器误判成物理设备
# 而要求 code signing 证书，直接报 "No code signing certificates are available"。
# 本脚本用 xcodebuild 显式 simulator destination + simctl 直装绕过，全程不碰签名。
# 并自愈 metro：探测 dev server 在不在，缺则后台拉起再等 ready（免「先另开终端 pnpm start」）。
#
# 用法：
#   pnpm ios              装现成产物 + 启动（改 JS/TS 无需重编时用，秒起）
#   pnpm ios:build        重编 native + 装 + 启动（动了 native 依赖/Podfile/app.json 时用）
#   pnpm ios --clear      顺带清 metro 缓存重启（改动「看着没生效」= 陈旧 bundle 时用）
#
# 覆盖模拟器：SIM="iPhone 17 Pro" pnpm ios（或 SIM_UDID=<UDID> 精确指定）
# 覆盖端口：  METRO_PORT=8082 pnpm ios
#
# worktree：默认端口按 checkout 路径哈希取 8100~8199（主仓恒 8081），且只复用**本 checkout**
# 的 metro——端口活着不等于是我们的，复用别人的会静默加载另一个分支的 bundle。
set -euo pipefail

SIM_NAME="${SIM:-iPhone 17}"
SCHEME="SiglaMobile"
WORKSPACE="ios/SiglaMobile.xcworkspace"
DERIVED="ios/build/ios"
APP_PATH="${DERIVED}/Build/Products/Debug-iphonesimulator/SiglaMobile.app"
# 本 checkout 的根（worktree 里 = worktree 根，主仓里 = 主仓根）。
CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# 默认 metro 端口：主仓 8081；worktree 各自按路径哈希取 8100~8199 的固定端口，
# 免得多个 worktree 与主仓互抢 8081（抢到的后果不是报错，是**静默连上别人的 bundle**）。
if [ -n "${METRO_PORT:-}" ]; then
  :
elif [[ "${CHECKOUT_ROOT}" == */.worktrees/* ]]; then
  METRO_PORT=$((8100 + $(printf '%s' "${CHECKOUT_ROOT}" | cksum | cut -d' ' -f1) % 100))
else
  METRO_PORT=8081
fi
METRO_LOG="${TMPDIR:-/tmp}/sigla-metro-${METRO_PORT}.log"

# 参数解析（位置无关）：`build` = 重编 native；`--clear` = 清 metro 缓存重启
BUILD=0
CLEAR=0
for arg in "$@"; do
  case "${arg}" in
    build) BUILD=1 ;;
    --clear) CLEAR=1 ;;
    *) echo "✗ 未知参数：${arg}（用 build / --clear）" >&2; exit 1 ;;
  esac
done

# ── 工具链 ────────────────────────────────────────────────────────────────
# xcode-select 指向 CommandLineTools 时 xcrun 找不到 simctl / xcodebuild（报
# "unable to find utility"）。本机装了 Xcode 就临时指过去，不动全局 xcode-select（要 sudo）。
if ! xcrun --find simctl >/dev/null 2>&1; then
  for xcode_app in /Applications/Xcode*.app; do
    if [ -x "${xcode_app}/Contents/Developer/usr/bin/simctl" ]; then
      export DEVELOPER_DIR="${xcode_app}/Contents/Developer"
      echo "› xcode-select 未指向 Xcode，临时使用 ${DEVELOPER_DIR}"
      break
    fi
  done
fi

# ── metro 自愈 ────────────────────────────────────────────────────────────
# shellcheck source=metro-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/metro-lib.sh"

# ── 目标模拟器 ────────────────────────────────────────────────────────────
# 取 UDID：SIM_UDID 显式指定优先（scripts/dev-slot.mjs 按它锁设备，不能让名字匹配选偏）；
# 否则按名字精确匹配 available 列表
UDID="${SIM_UDID:-$(xcrun simctl list devices available | grep -F "${SIM_NAME} (" | head -1 | grep -oE '[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}')}"
if [ -z "${UDID}" ]; then
  echo "✗ 找不到可用模拟器：${SIM_NAME}" >&2
  echo "  现有可用模拟器：" >&2
  xcrun simctl list devices available | grep -i iphone >&2
  exit 1
fi
echo "› 目标模拟器：${SIM_NAME} (${UDID})"

# ── 可选：重编 native ─────────────────────────────────────────────────────
if [ "${BUILD}" = "1" ]; then
  echo "› xcodebuild 重编 native（simulator destination，不走签名）…"
  xcodebuild \
    -workspace "${WORKSPACE}" \
    -scheme "${SCHEME}" \
    -configuration Debug \
    -destination "id=${UDID}" \
    -derivedDataPath "${DERIVED}" \
    build
fi

if [ ! -d "${APP_PATH}" ]; then
  echo "✗ 找不到产物：${APP_PATH}" >&2
  echo "  先跑 pnpm ios:build 编一次。" >&2
  exit 1
fi

# App 身份随构建网络变（ADR-0303：testnet = pro.sigla.mobile.testnet / mainnet = pro.sigla.mobile），
# 从产物 Info.plist 读，不写死；dev-client 连 metro 的深链走 bundle id 同名 scheme（两网各自唯一）。
# 🔴 切网络（改 .env.local 的 EXPO_PUBLIC_HL_NETWORK）后 ios/ 的 CNG 产物仍是旧身份：先
# `pnpm --filter mobile exec expo prebuild --platform ios --clean` 再 `pnpm ios:build`。
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "${APP_PATH}/Info.plist")"

# ── metro 就绪（先于装机，装完立刻能连）───────────────────────────────────
ensure_metro

# ── boot + 装 + 深链启动 ──────────────────────────────────────────────────
# Xcode 27 起 Apple 删了 Simulator.app，模拟器 GUI 并入 DeviceHub.app——
# 老写法 `open -a Simulator` 必挂，脚本会断在装机之前。DeviceHub 没法用命令行
# 指定设备，开出来后在左侧列表点本台的设备行即可。
open -a Simulator 2>/dev/null || open -a DeviceHub 2>/dev/null || true
xcrun simctl boot "${UDID}" 2>/dev/null || true
xcrun simctl bootstatus "${UDID}" >/dev/null 2>&1 || true

echo "› 安装 ${APP_PATH}"
xcrun simctl install "${UDID}" "${APP_PATH}"

# 深链带 metro URL 启动：冷启 `simctl launch`（不带 URL）→ 全新原生构建无缓存
# dev server 地址 → RCTFatal / handleBundleLoadingError（纯 launch 坑，与 JS/构建无关）。
echo "› 启动 ${BUNDLE_ID} → 深链连 metro :${METRO_PORT}"
xcrun simctl openurl "${UDID}" "${BUNDLE_ID}://expo-development-client/?url=http://localhost:${METRO_PORT}"

echo "✓ 完成。App 内 Cmd+R 可 reload；改「看着没生效」→ 重跑加 --clear。"
