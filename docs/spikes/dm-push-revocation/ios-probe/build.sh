#!/bin/sh
# SIGLA-2142 spike 探针构建：单文件 UIKit App，不需要 Xcode 工程。
set -eu
cd "$(dirname "$0")"
SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
mkdir -p build/DmPushProbe.app
xcrun swiftc -sdk "$SDK" -target arm64-apple-ios16.0-simulator -O \
  -o build/DmPushProbe.app/DmPushProbe main.swift
cp Info.plist build/DmPushProbe.app/Info.plist
codesign --force --sign - build/DmPushProbe.app
echo "built: $(pwd)/build/DmPushProbe.app"
