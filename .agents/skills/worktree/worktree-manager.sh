#!/usr/bin/env bash
#
# worktree-manager.sh — Sigo 隔离 worktree 生命周期管理
#
# 用法：
#   bash .agents/skills/worktree/worktree-manager.sh create <branch> [base] [--no-env] [--fetch]
#   bash .agents/skills/worktree/worktree-manager.sh list
#   bash .agents/skills/worktree/worktree-manager.sh remove <name|path> [--force]
#   bash .agents/skills/worktree/worktree-manager.sh prune
#
# 设计约束：
#   - worktree 只落在主检出根的 .scratch/worktrees/<拍平分支名>，该目录已被 .gitignore 忽略。
#   - create 只读主检出的 ignored .env* 做快照，不覆盖目标已有文件；不安装依赖、不动进程。
#   - remove 默认拒绝未提交改动，只允许 .scratch/worktrees 下的链接 worktree，分支保留。
#   - 不自动 fetch / prune；--fetch 与 prune 都是显式动作。
#
set -euo pipefail

WORKTREES_REL=".scratch/worktrees"

die() { printf '错误: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*" >&2; }

resolve_main_root() {
  local common
  common="$(git rev-parse --git-common-dir 2>/dev/null)" || die "不在 git 仓库内"
  case "$common" in
    /*) ;;
    *) common="$PWD/$common" ;;
  esac
  common="$(cd "$common" && pwd -P)"
  dirname "$common"
}

flatten() { printf '%s' "$1" | tr '/' '-'; }

branch_worktree_path() {
  local branch="$1"
  git worktree list --porcelain | awk -v ref="refs/heads/$branch" '
    /^worktree / { path = substr($0, 10) }
    /^branch / && $0 == "branch " ref { print path; exit }
  '
}

ensure_scratch_ignored() {
  git check-ignore -q --no-index ".scratch/" ||
    die ".scratch/ 未被 git 忽略；先确认 .gitignore，再建 worktree"
}

copy_env_files() {
  local src="$1" dst="$2" rel count=0
  local files
  files="$(cd "$src" && git ls-files --others --ignored --exclude-standard --directory \
    -- ':(glob).env*' ':(glob)**/.env*' 2>/dev/null |
    grep -vE '^(\.scratch|node_modules)/' |
    grep -vE '(^|/)\.env\.example$' || true)"

  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    [ -f "$src/$rel" ] || continue
    if [ -e "$dst/$rel" ] || [ -L "$dst/$rel" ]; then
      info "   跳过已存在: $rel"
      continue
    fi
    mkdir -p "$dst/$(dirname "$rel")"
    cp "$src/$rel" "$dst/$rel"
    info "   复制: $rel"
    count=$((count + 1))
  done <<< "$files"

  info "   env 快照: $count 个文件"
}

cmd_create() {
  local branch="" base="" copy_env=1 fetch=0
  local positional=() arg
  for arg in "$@"; do
    case "$arg" in
      --no-env) copy_env=0 ;;
      --fetch) fetch=1 ;;
      -h|--help) usage; exit 0 ;;
      -*) die "未知参数: $arg" ;;
      *) positional+=("$arg") ;;
    esac
  done
  [ "${#positional[@]}" -ge 1 ] || die "用法: create <branch> [base] [--no-env] [--fetch]"
  branch="${positional[0]}"
  [ "${#positional[@]}" -le 2 ] || die "参数过多: create <branch> [base] [--no-env] [--fetch]"
  base="${positional[1]:-}"

  git check-ref-format --branch "$branch" >/dev/null 2>&1 ||
    die "分支名不合法: $branch"

  # 先取调用处 HEAD，保证从哪个 worktree 调用就从哪个基线切，而不是主检出的当前分支。
  local caller_head
  caller_head="$(git rev-parse --verify 'HEAD^{commit}')" ||
    die "当前没有可用提交作为基线"

  local start=""
  if [ -n "$base" ]; then
    start="$(git rev-parse --verify "$base^{commit}" 2>/dev/null)" ||
      die "基线不存在或不是提交: $base"
  else
    start="$caller_head"
  fi

  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  ensure_scratch_ignored

  if [ "$fetch" -eq 1 ]; then
    info "→ git fetch origin"
    git fetch origin || die "git fetch origin 失败；去掉 --fetch 可只用本地 refs"
  fi

  local rel_path="$WORKTREES_REL/$(flatten "$branch")"
  local abs_path="$main_root/$rel_path"
  [ ! -e "$abs_path" ] || die "目录已存在: ${rel_path}；先 list/remove"

  local checked_out
  checked_out="$(branch_worktree_path "$branch")"
  [ -z "$checked_out" ] || die "分支 $branch 已在检出中: $checked_out"

  mkdir -p "$main_root/$WORKTREES_REL"

  if git show-ref --verify --quiet "refs/heads/$branch"; then
    info "→ 挂载已有本地分支: $branch"
    git worktree add "$abs_path" "$branch" >&2
  elif git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    info "→ 基于 origin/$branch 建立跟踪分支: $branch"
    git worktree add --track -b "$branch" "$abs_path" "refs/remotes/origin/$branch" >&2
  else
    info "→ 从 $start 新建分支: $branch"
    git worktree add --no-track -b "$branch" "$abs_path" "$start" >&2
  fi

  if [ "$copy_env" -eq 1 ]; then
    info "→ 从主检出复制 ignored .env* 快照"
    copy_env_files "$main_root" "$abs_path"
  fi

  info ""
  info "✅ worktree 就绪: $abs_path"
  info "   下一步: cd $abs_path && pnpm install --frozen-lockfile"
  printf '%s\n' "$abs_path"
}

cmd_list() {
  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  git worktree list
}

cmd_remove() {
  local force=0 name="" arg
  local positional=()
  for arg in "$@"; do
    case "$arg" in
      --force) force=1 ;;
      -h|--help) usage; exit 0 ;;
      -*) die "未知参数: $arg" ;;
      *) positional+=("$arg") ;;
    esac
  done
  [ "${#positional[@]}" -eq 1 ] || die "用法: remove <name|path> [--force]"
  name="${positional[0]}"

  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  local main_real
  main_real="$(cd "$main_root" && pwd -P)"

  local abs_path
  case "$name" in
    /*) abs_path="$name" ;;
    *) abs_path="$main_root/$WORKTREES_REL/$(flatten "$name")" ;;
  esac

  [ -d "$abs_path" ] || die "找不到 worktree: $name；用 list 查看"
  local abs_real
  abs_real="$(cd "$abs_path" && pwd -P)"
  [ "$abs_real" = "$main_real" ] && die "拒绝删除主检出: $main_real"
  case "$abs_real" in
    "$main_real/$WORKTREES_REL/"*) ;;
    *) die "只允许删除 $main_real/$WORKTREES_REL/ 下的 worktree: $abs_real" ;;
  esac

  # 与 git worktree remove 同判据：任何未提交/未跟踪（不含 ignored）改动都先停。
  if [ "$force" -eq 0 ] && [ -n "$(git -C "$abs_real" status --porcelain)" ]; then
    die "worktree 有未提交改动，已拒绝删除；确认丢弃再加 --force: $abs_real"
  fi

  # .scratch 被 gitignore，git status 看不到；验收证据常放在这里，删 worktree 会一起删掉。
  if [ "$force" -eq 0 ] && [ -d "$abs_real/.scratch" ] && [ -n "$(ls -A "$abs_real/.scratch")" ]; then
    die "worktree 的 .scratch 里有文件（多为验收证据），已拒绝删除；先移到 $main_real/.scratch/<票号>/，确认不要再加 --force: $abs_real/.scratch"
  fi

  if [ "$force" -eq 1 ]; then
    git worktree remove --force "$abs_real"
  else
    git worktree remove "$abs_real"
  fi

  info "✅ 已删除 worktree: ${abs_real}（分支保留；合并后自行 git branch -d）"
}

cmd_prune() {
  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  git worktree prune -v
  info "✅ 已清理陈旧 worktree 记录（活跃检出未动）"
}

usage() {
  cat >&2 <<'EOF'
worktree-manager.sh — Sigo 隔离 worktree 管理

  create <branch> [base] [--no-env] [--fetch]
      在主检出 .scratch/worktrees/<拍平分支名> 建 worktree。
      本地已有分支则挂载，仅有 origin/<branch> 则建跟踪分支，否则从 base 新建；
      base 缺省为当前命令所在检出的 HEAD。默认复制主检出 ignored .env* 快照，
      --no-env 跳过；--fetch 才联网抓 origin。不安装依赖、不动进程。

  list
      列出所有 worktree（主检出 + 链接检出）。

  remove <name|path> [--force]
      只删 .scratch/worktrees 下的 worktree，默认拒绝未提交改动；--force 丢弃改动。
      分支保留。主检出一律拒绝。

  prune
      清理目录已消失的陈旧 worktree 记录；活跃检出不受影响。
EOF
}

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    create) cmd_create "$@" ;;
    list)   cmd_list "$@" ;;
    remove) cmd_remove "$@" ;;
    prune)  cmd_prune "$@" ;;
    ""|-h|--help|help) usage ;;
    *) die "未知命令: ${cmd}（支持 create / list / remove / prune）" ;;
  esac
}

main "$@"
