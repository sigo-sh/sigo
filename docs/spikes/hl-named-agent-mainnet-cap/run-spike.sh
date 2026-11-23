#!/bin/zsh
# 用法：docs/spikes/hl-named-agent-mainnet-cap/run-spike.sh <env 文件> <master 地址> [all|cleanup]
#   env 文件里放一行 SPIKE_MAINNET_PK=0x...（建议放仓库外，如 ~/.sigla-spike-mainnet.env）
#   master 地址用作二次确认，与私钥推出的地址不符时只做只读快照
set -e
ENV_ABS="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/../../.."
DIR=docs/spikes/hl-named-agent-mainnet-cap
cp $DIR/probe.mts packages/shared-kernel/.spike-named-agent-mainnet.mts
trap 'rm -f packages/shared-kernel/.spike-named-agent-mainnet.mts' EXIT
cd packages/shared-kernel
ENV_FILE="$ENV_ABS" CONFIRM_MAINNET="$2" PHASE="${3:-all}" MASTER_PK_VAR="${MASTER_PK_VAR:-SPIKE_MAINNET_PK}" SACRIFICE_NAME="${SACRIFICE_NAME:-}" OUT=../../$DIR/result.json \
  pnpm exec tsx .spike-named-agent-mainnet.mts
