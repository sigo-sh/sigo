#!/bin/sh
# SIGLA-1838 spike：复制探针到 packages/shared-kernel/（借它的依赖）跑一次，结果写回本目录 result.json。私钥只按变量名读 apps/web/.env.local。
set -e
cd "$(dirname "$0")/../../.."
cp docs/spikes/hl-twap-margin-leverage/probe.mts packages/shared-kernel/.spike-twap-margin.mts
cd packages/shared-kernel
ENV_FILE=../../apps/web/.env.local OUT=../../docs/spikes/hl-twap-margin-leverage/result.json pnpm exec tsx .spike-twap-margin.mts
rm -f .spike-twap-margin.mts
