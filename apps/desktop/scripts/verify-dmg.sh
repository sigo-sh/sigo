#!/usr/bin/env bash
set -euo pipefail

dmg=${1:?Please provide a DMG path}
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
# No unpacked native modules should remain: the terminal host was removed (ADR-0028).
if [[ -e "$app/Contents/Resources/app.asar.unpacked" ]]; then
  echo "DMG must not contain app.asar.unpacked (native modules)." >&2
  exit 1
fi
codesign --verify --deep --strict "$app"
if [[ "${SIGO_DESKTOP_SIGNED:-false}" == true ]]; then
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=4 "$app"
fi

SIGO_TEST_DESKTOP=1 SIGO_TEST_DESKTOP_EXECUTABLE="$app/Contents/MacOS/Sigo" \
  pnpm exec playwright test --config tooling/tests/playwright.config.ts --project=desktop \
  tooling/tests/desktop-hosting.spec.ts -g 'desktop protocol serves built web assets directly'
