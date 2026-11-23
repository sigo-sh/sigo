#!/bin/zsh
set -e
cd "$(dirname "$0")/../../.."
cp docs/spikes/hl-named-agent-fourth-approve/probe.mts packages/shared-kernel/.spike-named-agent.mts
cd packages/shared-kernel
ENV_FILE=../../apps/web/.env.local OUT=../../docs/spikes/hl-named-agent-fourth-approve/result.json pnpm exec tsx .spike-named-agent.mts
