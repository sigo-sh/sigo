#!/usr/bin/env bash
#
# isolated-core.sh — 验收用隔离 core 的唯一入口（up / desktop / down）。
#
# 用法（在仓库根目录）：
#   ROOT=$(bash tooling/accept/isolated-core.sh up) && . "$ROOT/env.sh"
#   bash tooling/accept/isolated-core.sh desktop "$ROOT"   # 可选：起桌面工作台，走本机发现
#   bash tooling/accept/isolated-core.sh down "$ROOT"      # 只清本次 ROOT 的桌面、core 与目录
#
# up 建临时 HOME / XDG / SIGO_STATE_DIR，把变量写进 $ROOT/env.sh，启动 core 和探针；
# 探针的 `hc run` JSON 写在 $ROOT/probe-run.json，旁路 socket 是 $ROOT/probe.sock。
# stdout 只输出 ROOT 一行，日志走 stderr。任何一步失败立即退出，hc 命令只在
# HC_SOCKET 已断言落在本次 ROOT 下之后才执行，绝不会连到日常 core。
set -euo pipefail

PREFIX=/tmp/sigo-accept.

die() { printf '错误: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*" >&2; }

# 清掉从 herdr 终端或日常 shell 继承、会把 hc 引到别处的变量。
scrub() {
  unset HC_SOCKET HC_SESSION HC_TERMINAL_SOCKET HC_TERMINAL_ID HC_SCOPE \
    SIGO_RELAY_ORIGIN SIGO_WEB_ORIGIN SIGO_CORE_SOCKETS || true
}

# 加载 ROOT 的变量，并断言 HC_SOCKET 属于这个 ROOT。
load() {
  local root="$1"
  case "$root" in "$PREFIX"*) ;; *) die "ROOT 必须是 ${PREFIX}*：'$root'" ;; esac
  [ -f "$root/env.sh" ] || die "缺少 $root/env.sh"
  scrub
  # shellcheck disable=SC1091
  . "$root/env.sh"
  case "${HC_SOCKET:-}" in "$root"/*) ;; *) die "HC_SOCKET 不在 $root 下：'${HC_SOCKET:-}'" ;; esac
}

repo_root() { git rev-parse --show-toplevel; }

cmd_up() {
  command -v hc >/dev/null || die "找不到 hc"
  local root session
  root=$(mktemp -d "${PREFIX}XXXXXX")
  session="sigo-accept-$(date +%s)"
  mkdir -m 700 "$root/herdr-core"
  # HC_SOCKET 放在 herdr-core/<session>.sock：显式连接和桌面本机发现都能用。
  cat > "$root/env.sh" <<EOF
export HOME="$root"
export HC_SESSION="$session"
export HC_SOCKET="$root/herdr-core/$session.sock"
export XDG_RUNTIME_DIR="$root"
export XDG_CONFIG_HOME="$root"
export XDG_STATE_HOME="$root"
export XDG_DATA_HOME="$root"
export XDG_CACHE_HOME="$root"
export SIGO_STATE_DIR="$root/sigo-state"
EOF
  load "$root"
  cd "$(repo_root)"
  hc server start >&2
  hc run --bg --no-parent --no-notify --name acceptance-probe \
    python3 docs/prototypes/dual-viewer/probe.py "$root/probe.sock" > "$root/probe-run.json"
  info "core: $HC_SOCKET"
  info "探针: $(cat "$root/probe-run.json")"
  printf '%s\n' "$root"
}

cmd_desktop() {
  local root="${1:-}"
  load "$root"
  local desktop
  desktop="$(repo_root)/apps/desktop"
  [ -f "$desktop/dist/main.js" ] || die "先在仓库根目录跑 pnpm build"
  # 新 worktree 没有 Electron 运行时，首次 require 会下载。
  (cd "$desktop" && node -p "require('electron')" >/dev/null)
  (
    unset HC_SOCKET # 去掉显式 socket，验证本机发现
    cd "$desktop"
    nohup ./node_modules/.bin/electron . --user-data-dir="$root/electron" \
      > "$root/desktop.log" 2>&1 &
    printf '%s\n' "$!" > "$root/desktop.pid"
  )
  info "桌面 PID $(cat "$root/desktop.pid")，日志 $root/desktop.log"
}

cmd_down() {
  local root="${1:-}"
  load "$root"
  local pid
  for pid in $(cat "$root/desktop.pid" 2>/dev/null) $(pgrep -f "user-data-dir=$root/electron" || true); do
    if ps -o command= -p "$pid" 2>/dev/null | grep -qF "$root"; then kill "$pid" 2>/dev/null || true; fi
  done
  hc server stop >&2 || true
  rm -rf "$root"
  info "已清理 $root"
}

case "${1:-}" in
  up) cmd_up ;;
  desktop) cmd_desktop "${2:-}" ;;
  down) cmd_down "${2:-}" ;;
  *) die "用法：isolated-core.sh up | desktop <ROOT> | down <ROOT>" ;;
esac
