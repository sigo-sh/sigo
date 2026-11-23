#!/usr/bin/env bash
# 把本机（macOS）接成 CI runner，可开多个实例（docs/agents/ci-runner.md「本机 mac 第二 runner」）。
#
# 做的事：写 runner.env → 按实例建 VM 内命名卷并 chown → 生成 launchd 单元并 kickstart。
# 用同一个 scripts/ci-runner/run-once.sh、同一个镜像 digest、同一组标签 self-hosted,linux,sigla：
# 所有 runner 谁空谁接单，本机合盖 / 关机时 job 自动落回东京那台。
#
# 用法：
#   scripts/ci-runner/macos-install.sh                      # 首次部署，1 个实例（交互输入 PAT）
#   INSTANCES=2 GH_RUNNER_PAT=... scripts/ci-runner/macos-install.sh   # 2 个实例，非交互
#   容量默认按「VM 资源 ÷ 实例数」推，也可用 CPUS= / MEMORY= 直接指定每个实例的上限。
#   卸载见文档「本机 mac 第二 runner」的运维段。
set -euo pipefail

RUN_ONCE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/run-once.sh"
PLIST_TEMPLATE="$(dirname "$RUN_ONCE")/com.sigla.ci-runner.plist"
CI_HOME=${SIGLA_CI_HOME:-$HOME/.sigla/ci}
ENV_FILE="$CI_HOME/runner/runner.env"
LABEL_PREFIX=com.sigla.ci-runner
LOG_PREFIX="$HOME/Library/Logs/sigla-ci-runner"
LAUNCH_DIR="$HOME/Library/LaunchAgents"
VOLUME_PREFIX=${VOLUME_PREFIX:-sigla-ci-}
INSTANCES=${INSTANCES:-1}

die() { echo "macos-install：$*" >&2; exit 1; }

case "$INSTANCES" in *[!0-9]*) die "INSTANCES 须为数字，收到「${INSTANCES}」" ;; esac
[ "$INSTANCES" -ge 1 ] && [ "$INSTANCES" -le 4 ] || die "INSTANCES 取 1..4（再多就只在抢本机 CPU，收益不到 1 分钟）"

[ "$(uname -s)" = Darwin ] || die "只用于 macOS（Linux 主机走 systemd 模板单元，见 docs/agents/ci-runner.md）"
[ -f "$RUN_ONCE" ] || die "$RUN_ONCE 不存在"
[ -f "$PLIST_TEMPLATE" ] || die "$PLIST_TEMPLATE 不存在"

command -v docker >/dev/null || die "没装 docker CLI：先装 Docker Desktop 并启动一次"
docker info >/dev/null 2>&1 || die "docker daemon 没在跑：启动 Docker Desktop 后重试"

# 镜像 digest 只在 run-once.sh 写一份；这里读出来给建卷 / 预热用，读不到就报错而不是猜一个 tag。
IMAGE=${IMAGE:-$(sed -n 's/^IMAGE=${IMAGE:-\(.*\)}$/\1/p' "$RUN_ONCE")}
[ -n "$IMAGE" ] || die "从 $RUN_ONCE 读不到 IMAGE 默认值"

# ---- 1. runner.env（600）：PAT 与容量参数 ------------------------------------
# 容量按「VM 实际资源 ÷ 实例数」推，并给 VM 自身留 2G；上限单实例 6 核 / 8G（东京机是 3 核 / 5G）。
# 容器上限超过 VM 总量时 docker run 会直接失败，所以这里不能写死一个数。
vm_cpus=$(docker info --format '{{.NCPU}}')
vm_mem_gib=$(( $(docker info --format '{{.MemTotal}}') / 1073741824 ))
if [ -z "${CPUS:-}" ]; then
  CPUS=$(( vm_cpus / INSTANCES ))
  if [ "$CPUS" -gt 6 ]; then CPUS=6; fi
  if [ "$CPUS" -lt 2 ]; then CPUS=2; fi
fi
if [ -z "${MEMORY:-}" ]; then
  mem_gib=$(( (vm_mem_gib - 2) / INSTANCES ))
  if [ "$mem_gib" -gt 8 ]; then mem_gib=8; fi
  if [ "$mem_gib" -lt 3 ]; then mem_gib=3; fi
  MEMORY="${mem_gib}g"
fi
PIDS=${PIDS:-1024}
# 默认跟随宿主架构（Apple Silicon = 原生 arm64）；linux/amd64 走 Rosetta，与东京机同架构。
PLATFORM=${PLATFORM:-$(sed -n 's/^PLATFORM=//p' "$ENV_FILE" 2>/dev/null)}
platform_args=()
if [ -n "$PLATFORM" ]; then
  platform_args=(--platform "$PLATFORM")
fi

mkdir -p "$CI_HOME/runner" "$(dirname "$LOG_PREFIX")" "$LAUNCH_DIR"
chmod 700 "$CI_HOME" "$CI_HOME/runner"

# 所有实例共用一份 env：容量参数对每个实例相同（要差异化就改 run-once.sh 的默认值，别在这里加分支）。
# 已有 env 时保留 PAT、改写容量——否则重跑脚本调实例数 / 调 VM 资源都不会生效。
if [ -f "$ENV_FILE" ]; then
  pat=$(sed -n 's/^GH_RUNNER_PAT=//p' "$ENV_FILE")
  [ -n "$pat" ] || die "已有 ${ENV_FILE} 里读不到 GH_RUNNER_PAT（删掉重跑，或手工补一行）"
  echo "更新 ${ENV_FILE}：保留 PAT，每实例 CPUS=$CPUS MEMORY=$MEMORY"
else
  pat=${GH_RUNNER_PAT:-}
  if [ -z "$pat" ]; then
    [ -t 0 ] || die "非交互环境：请用 GH_RUNNER_PAT=... 传 PAT"
    printf 'fine-grained PAT（resource owner = siglahq，权限只给 Organization → Self-hosted runners: Read and write）：' >&2
    IFS= read -rs pat
    printf '\n' >&2
  fi
  [ -n "$pat" ] || die "PAT 为空"
  echo "写入 ${ENV_FILE}（每实例 CPUS=$CPUS MEMORY=$MEMORY PIDS=${PIDS} PLATFORM=${PLATFORM:-native}）"
fi
umask 077
{
  printf 'GH_RUNNER_PAT=%s\n' "$pat"
  printf 'CPUS=%s\nMEMORY=%s\nPIDS=%s\n' "$CPUS" "$MEMORY" "$PIDS"
  if [ -n "$PLATFORM" ]; then printf 'PLATFORM=%s\n' "$PLATFORM"; fi
} >"$ENV_FILE"
unset pat

# ---- 2. Docker VM 容量自检（不改设置，只提醒） ------------------------------
need_mem_gib=$(( ${MEMORY%g} * INSTANCES + 2 ))
if [ "$vm_cpus" -lt $(( CPUS * INSTANCES )) ] || [ "$vm_mem_gib" -lt "$need_mem_gib" ]; then
  echo "⚠️  Docker VM 只有 ${vm_cpus} 核 / ${vm_mem_gib}G，${INSTANCES} 个实例各要 ${CPUS} 核 / ${MEMORY}（合计约 ${need_mem_gib}G）：" >&2
  echo "    Docker Desktop → Settings → Resources 调大（夜间 test 单 job 峰值约 5G），改完重跑本脚本；否则实例会因 cgroup 上限直接失败。" >&2
fi

# ---- 3. 每实例一套命名卷 + 归 uid 1001 --------------------------------------
# 缓存放 VM 内（不挂 macOS 目录）：virtiofs 上 pnpm 的小文件读写慢，uid 也映射不过来。
# 卷名带实例号：两个实例同时装依赖时不抢同一个 store / 浏览器目录。
echo "预热镜像 $IMAGE …"
docker pull -q ${platform_args[@]+"${platform_args[@]}"} "$IMAGE" >/dev/null
for n in $(seq 1 "$INSTANCES"); do
  for d in pnpm-store ms-playwright toolcache; do
    vol="${VOLUME_PREFIX}${d}-${n}"
    docker volume create "$vol" >/dev/null
    # 容器内 runner 用户是 uid 1001 / gid 121；用镜像自带的 chown 以 root 跑一次（幂等）。
    docker run --rm ${platform_args[@]+"${platform_args[@]}"} --user 0:0 --entrypoint chown -v "$vol:/cache/$d" "$IMAGE" -R 1001:121 "/cache/$d"
  done
done

# ---- 4. 每个实例一个 launchd 单元 -------------------------------------------
# 历史单实例标签（com.sigla.ci-runner）先卸掉，避免和新标签并存抢同一个实例号 1。
launchctl bootout "gui/$UID/$LABEL_PREFIX" 2>/dev/null || true
rm -f "$LAUNCH_DIR/$LABEL_PREFIX.plist"

# INSTANCES 调小：多出来的单元一并卸掉（卷留着，回头调大能直接复用）。
for plist in "$LAUNCH_DIR/$LABEL_PREFIX".*.plist; do
  [ -e "$plist" ] || continue
  n=$(basename "$plist" .plist | sed "s/^${LABEL_PREFIX}\.//")
  case "$n" in *[!0-9]*) continue ;; esac
  if [ "$n" -gt "$INSTANCES" ]; then
    launchctl bootout "gui/$UID/$LABEL_PREFIX.$n" 2>/dev/null || true
    rm -f "$plist"
    echo "卸掉多余实例 $n"
  fi
done

tmp_plist=$(mktemp)
trap 'rm -f "$tmp_plist"' EXIT
for n in $(seq 1 "$INSTANCES"); do
  label="$LABEL_PREFIX.$n"
  plist_path="$LAUNCH_DIR/$label.plist"
  # 路径里可能有空格，用 sed 的 | 分隔符避开；占位符替换后校验文件合法。
  sed -e "s|__LABEL__|$label|g" \
      -e "s|__INSTANCE__|$n|g" \
      -e "s|__RUN_ONCE__|$RUN_ONCE|g" \
      -e "s|__ENV_FILE__|$ENV_FILE|g" \
      -e "s|__LOG__|$LOG_PREFIX-$n.log|g" \
      "$PLIST_TEMPLATE" >"$tmp_plist"
  plutil -lint "$tmp_plist" >/dev/null || die "实例 $n 生成的 plist 不合法"

  # 已在跑的先停掉再装（重跑本脚本 = 升级脚本 / 改容量参数 / 改实例数）。
  launchctl bootout "gui/$UID/$label" 2>/dev/null || true
  cp "$tmp_plist" "$plist_path"
  chmod 644 "$plist_path"
  launchctl bootstrap "gui/$UID" "$plist_path"
  launchctl enable "gui/$UID/$label" 2>/dev/null || true
  launchctl kickstart -k "gui/$UID/$label"
done

cat <<EOF

✅ 本机已装 ${INSTANCES} 个 runner 实例（标签 self-hosted,linux,sigla，runner group sigla-ci）
   每实例 ${CPUS} 核 / ${MEMORY} / ${PIDS} pids

  状态   launchctl print gui/$UID/${LABEL_PREFIX}.1 | head -30
  日志   tail -f ${LOG_PREFIX}-1.log
  容器   docker ps --filter name=sigla-ci-runner- ; docker stats sigla-ci-runner-1 sigla-ci-runner-2
  改实例数  INSTANCES=2 scripts/ci-runner/macos-install.sh   # 当前 job 会被打断
  下线   for n in \$(seq 1 ${INSTANCES}); do launchctl bootout gui/$UID/${LABEL_PREFIX}.\$n; done

合盖 / 关机 = 这台上的实例一起掉线，排队中的 job 会自动落回东京那台；已经在这台跑着的 job 会红，重跑一次即可。
EOF
