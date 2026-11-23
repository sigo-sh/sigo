#!/bin/sh
# SIGLA-1837 spike：复制探针到 packages/shared-kernel/（借它的依赖）跑一次，结果写回本目录 result.json。私钥只按变量名读 apps/web/.env.local。
set -e
cd "$(dirname "$0")/../../.."
cp docs/spikes/hl-modify-trailing-tpsl/probe.mts packages/shared-kernel/.spike-modify-trailing.mts
cd packages/shared-kernel
ENV_FILE=../../apps/web/.env.local OUT=../../docs/spikes/hl-modify-trailing-tpsl/result.json pnpm exec tsx .spike-modify-trailing.mts
rm -f .spike-modify-trailing.mts
