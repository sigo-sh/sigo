#!/usr/bin/env bash
# 自建 CI runner 的单次生命周期（ADR-0308 §7，部署步骤见 docs/agents/ci-runner.md）。
#
# 由 systemd 模板单元（sigla-ci-runner@<n>.service，Restart=always）或 macOS 的 launchd 单元
# （~/Library/LaunchAgents/com.sigla.ci-runner.plist，KeepAlive）反复拉起，第一个参数 = 实例号 n：每次
#   1. 在宿主机上用 PAT 换一枚短命 registration token（1 小时过期，只能注册 runner）；
#   2. `docker run --rm` 起一个全新的 ephemeral runner 容器，接一个 job 跑完即退出并被删除；
#   3. 进程退出 → systemd 再拉起下一轮 → 下一个 job 拿到的又是全新容器。
#
# PAT 只存在于宿主机的 env 文件（chmod 600），**不进容器**：容器里的 runner 用户有免密 sudo，
# 进容器的变量 job 都读得到，所以只给它短命 registration token。
set -euo pipefail

# 实例号：模板单元传 %i；进容器名，多实例同机不撞名（单元的 ExecStop 按同一名字停）。
INSTANCE=${1:-1}
case "$INSTANCE" in *[!0-9]*) echo "run-once：实例号须为数字，收到「${INSTANCE}」" >&2; exit 2 ;; esac

# 宿主平台：Linux（东京共享机，systemd 拉起）与 macOS（本机第二 runner，launchd 拉起）共用这一份脚本。
# 差异只有三处：默认路径、缓存挂载形态、`--memory-swap`（Docker Desktop 的 VM 不支持 swap 限额）。
case "$(uname -s)" in
  Linux) HOST_OS=linux ;;
  Darwin) HOST_OS=darwin ;;
  *) echo "run-once：不支持的宿主平台 $(uname -s)" >&2; exit 2 ;;
esac

if [ "$HOST_OS" = darwin ]; then
  DEFAULT_ENV_FILE="$HOME/.sigla/ci/runner/runner.env"
  DEFAULT_CACHE_DIR="$HOME/.sigla/ci/cache"
else
  DEFAULT_ENV_FILE=/home/ubuntu/sigla-ci/runner/runner.env
  DEFAULT_CACHE_DIR=/home/ubuntu/sigla-ci/cache
fi

ENV_FILE=${SIGLA_CI_RUNNER_ENV:-$DEFAULT_ENV_FILE}
# shellcheck disable=SC1090
. "$ENV_FILE" # 提供 GH_RUNNER_PAT；可选覆盖下面的默认值

ORG=${ORG:-siglahq}
LABELS=${LABELS:-self-hosted,linux,sigla}
# runner group：sigla-ci 组只开给 siglahq/sigla（selected repos），org 里其他仓库的 job 调度不到这台机器。
RUNNER_GROUP=${RUNNER_GROUP:-sigla-ci}
CPUS=${CPUS:-3}
MEMORY=${MEMORY:-5g}
# 进程 / 线程数上限（cgroup pids.max）：防 fork 失控拖垮同机生产服务。取值依据见 docs/agents/ci-runner.md「容量参数」。
PIDS=${PIDS:-1024}
# 镜像按 digest 钉死：上游 tag 每天重建，升级是显式动作（改这里 + 文档）。
IMAGE=${IMAGE:-myoung34/github-runner@sha256:711b858d06a7d68d4b3ceba87a5a169add769e72ee0895d8077583107586e3f8}
# 不许 runner.env 覆盖：各实例共用一份 env，覆盖会让多实例同名（互相 docker rm -f），也对不上单元的 ExecStop。
NAME=sigla-ci-runner-$INSTANCE
# 跨 job 持久的下载缓存（宿主卷）：pnpm store（内容寻址 + 安装时校验 integrity）与 Playwright 浏览器。
# 只缓存「下载物」，不缓存 node_modules / 工作区——每个 job 仍是全新容器、全新检出。
# 起因：全新容器每个 job 都要重下几百 MB 依赖（早期实测单次 install 最长 34 分钟；2026-11-18 东京机到 npm 约 48MB/s，命中卷后 Setup 段约 24s）。
CACHE_DIR=${CACHE_DIR:-$DEFAULT_CACHE_DIR}
# macOS 的缓存放在 Docker VM 内的命名卷里（前缀 + pnpm-store / ms-playwright / toolcache）。
# 不挂 macOS 目录：virtiofs 上 pnpm 的小文件读写比重新下载还慢，uid 1001 也映射不过来。
VOLUME_PREFIX=${VOLUME_PREFIX:-sigla-ci-}
# 每实例一套卷的后缀：两个实例同时装依赖时不抢同一个 store / 浏览器目录。
# 设 VOLUME_SUFFIX= （空）可让多实例共享同一套卷。
VOLUME_SUFFIX=${VOLUME_SUFFIX--$INSTANCE}
# 容器架构：默认跟随宿主（Apple Silicon = 原生 arm64）。设 PLATFORM=linux/amd64 走 Rosetta，让目标平台与
# 东京机一致——turbo 的任务哈希不含 OS / 架构，混跑时两边的产物会互相回放（docs「缓存键（防假绿）」）。
PLATFORM=${PLATFORM:-}

: "${GH_RUNNER_PAT:?runner.env 缺 GH_RUNNER_PAT}"

# Docker 没就绪（macOS 上 Docker Desktop 开机后要几十秒才起来）先等，别拿短命 token 空转注册。
for _ in $(seq 1 60); do
  docker info >/dev/null 2>&1 && break
  sleep 5
done
docker info >/dev/null 2>&1 || { echo "run-once：等不到 docker daemon（Docker Desktop 没在跑？），60s 后重试" >&2; sleep 60; exit 1; }

# 换 registration token（org 级；PAT 只需 org「Self-hosted runners」读写）。
resp=$(curl -fsS -X POST \
  -H "Authorization: Bearer ${GH_RUNNER_PAT}" \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  "https://api.github.com/orgs/${ORG}/actions/runners/registration-token") || resp=""
reg_token=$(printf '%s' "$resp" | sed -n 's/.*"token": *"\([^"]*\)".*/\1/p')
# 失败先睡 10s 再退出：service 的 RestartSec=1 只为正常路径提速，失败重试靠这里退避。
[ -n "$reg_token" ] || { echo "run-once：换 registration token 失败" >&2; sleep 10; exit 1; }

# 两个下载缓存目录须归容器内 runner 用户（uid 1001 / gid 121）所有，否则 job 写不进去。
# 宿主 ubuntu 用户无权 chown，首次部署用一次性容器设好（docs/agents/ci-runner.md），这里只校验不递归改。
# macOS 用的是 VM 内命名卷，宿主 stat 看不到容器里的 uid，由安装器建卷时就 chown 好。
if [ "$HOST_OS" = linux ]; then
  for d in pnpm-store ms-playwright toolcache; do
    [ "$(stat -c %u "$CACHE_DIR/$d" 2>/dev/null)" = 1001 ] || echo "run-once：$CACHE_DIR/$d 不归 uid 1001，job 将写不进缓存" >&2
  done
fi

# 缓存挂载：Linux = 宿主目录 bind mount；macOS = VM 内命名卷（见上面 VOLUME_PREFIX 的注释）。
cache_args=()
for d in pnpm-store ms-playwright toolcache; do
  if [ "$HOST_OS" = darwin ]; then
    cache_args+=(-v "${VOLUME_PREFIX}${d}${VOLUME_SUFFIX}:/cache/${d}")
  else
    cache_args+=(-v "$CACHE_DIR/${d}:/cache/${d}")
  fi
done

# 宿主机只读 git 镜像（git-mirror-sync.sh 维护）：存在才挂，挂只读；checkout 经 alternates 复用其对象。
# macOS 上默认没有（没有 systemd timer 跑同步，GIT_MIRROR 目录不会存在），checkout 直接向 GitHub 拉。
GIT_MIRROR=${GIT_MIRROR:-$CACHE_DIR/git/sigla.git}
mirror_args=()
if [ -d "$GIT_MIRROR/objects" ]; then
  mirror_args=(-v "$GIT_MIRROR:/cache/git/sigla.git:ro" -e GIT_ALTERNATE_OBJECT_DIRECTORIES=/cache/git/sigla.git/objects)
fi

# 上一轮被强杀残留的同名容器先清掉（--rm 正常路径下不会有）。
docker rm -f "$NAME" >/dev/null 2>&1 || true

# --memory-swap 与 --memory 相等 = 不许用 swap，超限直接 OOM（便于发现容量问题）；--pids-limit 超限 = fork 失败（EAGAIN）。
# Docker Desktop 的 VM 不支持 swap 限额（传了直接报错），macOS 上省掉这一项；VM 内存就是硬上限。
limit_args=(--cpus "$CPUS" --memory "$MEMORY")
if [ "$HOST_OS" = linux ]; then
  limit_args+=(--memory-swap "$MEMORY")
fi
limit_args+=(--pids-limit "$PIDS")
platform_args=()
if [ -n "$PLATFORM" ]; then
  platform_args=(--platform "$PLATFORM")
fi
# 不挂 docker.sock：检查类 job 不需要，挂了等于把宿主机 root 交给 job。
# 不 exec：容器非 0 退出（镜像拉不到 / docker 异常）时先睡 10s 再退，免得重启循环里狂刷 token API。
# 数组展开用 `${arr[@]+...}`：macOS 自带的 bash 3.2 在 set -u 下展开空数组会报 unbound variable。
rc=0
docker run --rm --name "$NAME" \
  "${limit_args[@]}" \
  ${platform_args[@]+"${platform_args[@]}"} \
  -e RUNNER_SCOPE=org \
  -e ORG_NAME="$ORG" \
  -e RUNNER_TOKEN="$reg_token" \
  -e RUNNER_NAME_PREFIX=sigla \
  -e RANDOM_RUNNER_SUFFIX=true \
  -e LABELS="$LABELS" \
  -e RUNNER_GROUP="$RUNNER_GROUP" \
  -e EPHEMERAL=1 \
  -e DISABLE_AUTO_UPDATE=1 \
  -e RUN_AS_ROOT=false \
  -e UNSET_CONFIG_VARS=true \
  ${cache_args[@]+"${cache_args[@]}"} \
  -e RUNNER_TOOL_CACHE=/cache/toolcache \
  -e AGENT_TOOLSDIRECTORY=/cache/toolcache \
  -e npm_config_store_dir=/cache/pnpm-store \
  -e pnpm_config_store_dir=/cache/pnpm-store \
  -e PLAYWRIGHT_BROWSERS_PATH=/cache/ms-playwright \
  ${mirror_args[@]+"${mirror_args[@]}"} \
  "$IMAGE" || rc=$?
if [ "$rc" -ne 0 ]; then
  echo "run-once：runner 容器退出码 ${rc}，10s 后重试" >&2
  sleep 10
fi
exit "$rc"
