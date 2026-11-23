#!/usr/bin/env bash
# CI runner 宿主机上的只读 git 镜像同步（SIGLA-2500 提速，部署见 docs/agents/ci-runner.md）。
#
# 为什么：服务器到 GitHub 很慢，全新 runner 容器每个 job 都要重新检出（实测单次 9 分钟）。
# 镜像的 objects 以只读卷挂进 runner 容器，并设 GIT_ALTERNATE_OBJECT_DIRECTORIES 指向它：
# actions/checkout 的 fetch 发现对象已在 alternates 里就不再下载（本机实测 97M → 0B）。
#
# 由 sigla-ci-git-mirror.timer 每分钟拉起一次。凭据是只读 fine-grained PAT（只有 sigla 仓库
# Contents: Read），只在宿主机 env 文件里，**不进容器**、不写进 git config（每次用 extraHeader 临时带上）。
set -euo pipefail

ENV_FILE=${SIGLA_CI_MIRROR_ENV:-/home/ubuntu/sigla-ci/mirror/mirror.env}
# shellcheck disable=SC1090
. "$ENV_FILE" # 提供 GH_MIRROR_PAT
: "${GH_MIRROR_PAT:?mirror.env 缺 GH_MIRROR_PAT}"

REPO_URL=${REPO_URL:-https://github.com/siglahq/sigla.git}
MIRROR=${MIRROR:-/home/ubuntu/sigla-ci/cache/git/sigla.git}
AUTH="Authorization: Basic $(printf 'x-access-token:%s' "$GH_MIRROR_PAT" | base64 -w0)"

if [ ! -d "$MIRROR/objects" ]; then
  mkdir -p "$(dirname "$MIRROR")"
  git init -q --bare "$MIRROR"
  git -C "$MIRROR" remote add --mirror=fetch origin "$REPO_URL"
  # 不自动 gc：repack 会删旧 pack，正在读 alternates 的 job 会找不到对象。只追加不删除。
  git -C "$MIRROR" config gc.auto 0
fi

# 只同步分支（tag / PR ref 用不上）；不 prune，保证正在跑的 job 依赖的对象一直在。
exec git -C "$MIRROR" -c http.extraHeader="$AUTH" fetch --quiet --no-tags origin '+refs/heads/*:refs/heads/*'
