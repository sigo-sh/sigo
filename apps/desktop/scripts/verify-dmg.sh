#!/usr/bin/env bash
set -euo pipefail

dmg=${1:?请提供 DMG 路径}
hdiutil verify "$dmg"
if [[ "${SIGO_DESKTOP_SIGNED:-false}" == true ]]; then
  codesign --verify "$dmg"
  xcrun stapler validate "$dmg"
fi
root=$(mktemp -d /tmp/sigo-dmg.XXXXXX)
mount="$root/mount"
mkdir "$mount"
attached=false
cleanup() {
  if [[ "$attached" == true ]]; then
    hdiutil detach "$mount" || return
  fi
  rm -rf -- "$root"
}
trap cleanup EXIT
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
attached=true
app="$root/Sigo.app"
ditto "$mount/Sigo.app" "$app"
hdiutil detach "$mount"
attached=false

lipo "$app/Contents/MacOS/Sigo" -verify_arch "$(uname -m)"
host="$app/Contents/Resources/app.asar.unpacked/node_modules/@sigo/terminal-host"
lipo "$host/dist/native/darwin-$(node -p 'process.arch')/terminal-host.node" -verify_arch "$(uname -m)"
codesign --verify --deep --strict "$app"
if [[ "${SIGO_DESKTOP_SIGNED:-false}" == true ]]; then
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=4 "$app"
fi

SIGO_TEST_DESKTOP=1 SIGO_TEST_DESKTOP_EXECUTABLE="$app/Contents/MacOS/Sigo" \
  pnpm exec playwright test --config tooling/tests/playwright.config.ts --project=desktop \
  tooling/tests/desktop-terminal-host.spec.ts -g '渲染端经端口收到 Host'
