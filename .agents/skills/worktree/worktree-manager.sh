#!/usr/bin/env bash
#
# worktree-manager.sh — Sigo 隔离 worktree 生命周期管理（create / list / remove / prune）
#
# 用法：
#   bash .agents/skills/worktree/worktree-manager.sh create <branch> [base] [--no-fetch] [--no-env]
#   bash .agents/skills/worktree/worktree-manager.sh list
#   bash .agents/skills/worktree/worktree-manager.sh remove <name|path> [--force] [--with-branch]
#   bash .agents/skills/worktree/worktree-manager.sh prune
#
# 设计约束：
#   - worktree 只落在主检出根的 .worktrees/<拍平分支名>，该目录已被仓库根 .gitignore 忽略。
#   - create 默认先 fetch；base 缺省为主检出当前分支；只读主检出的 ignored .env* / .dev.vars 做快照，
#     不覆盖目标已有文件；不安装依赖、不动进程。
#   - remove 默认拒绝未提交改动，只允许 .worktrees 下已登记的链接 worktree；分支默认保留。
#   - stdout 最后一行恒为新 worktree 绝对路径，其余日志走 stderr。
#
set -euo pipefail

WORKTREES_REL=".worktrees"

die() { printf '错误: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*" >&2; }

# 定位主检出根：取 --git-common-dir 的父目录。--show-toplevel 在 linked worktree 内返回自身，不能用。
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

# 必须在原始 cwd 下调用：判断当前是否在 linked worktree 内，用于禁止套娃。
in_linked_worktree() {
  [ "$(git rev-parse --git-dir)" != "$(git rev-parse --git-common-dir)" ]
}

is_registered_worktree() {
  local abs="$1"
  git worktree list --porcelain | grep -qxF "worktree $abs"
}

branch_worktree_path() {
  local branch="$1"
  git worktree list --porcelain | awk -v ref="refs/heads/$branch" '
    /^worktree / { path = substr($0, 10) }
    /^branch / && $0 == "branch " ref { print path; exit }
  '
}

ensure_worktrees_ignored() {
  git check-ignore -q --no-index "$WORKTREES_REL/" ||
    die "$WORKTREES_REL/ 未被 git 忽略；先确认 .gitignore 含 $WORKTREES_REL/，再建 worktree"
}

copy_env_files() {
  local src="$1" dst="$2" rel count=0
  local files
  files="$(cd "$src" && git ls-files --others --ignored --exclude-standard --directory \
    -- ':(glob).env*' ':(glob)**/.env*' ':(glob)**/.dev.vars' 2>/dev/null |
    grep -vE "^(\.worktrees|\.scratch|node_modules)/" |
    grep -vE '(^|/)node_modules/' |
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
  local branch="" base="" copy_env=1 fetch=1
  local positional=() arg
  for arg in "$@"; do
    case "$arg" in
      --no-env) copy_env=0 ;;
      --no-fetch) fetch=0 ;;
      --fetch) fetch=1 ;;
      -h|--help) usage; exit 0 ;;
      -*) die "未知参数: $arg" ;;
      *) positional+=("$arg") ;;
    esac
  done
  [ "${#positional[@]}" -ge 1 ] || die "用法: create <branch> [base] [--no-fetch] [--no-env]"
  branch="${positional[0]}"
  [ "${#positional[@]}" -le 2 ] || die "参数过多: create <branch> [base] [--no-fetch] [--no-env]"
  base="${positional[1]:-}"

  git check-ref-format --branch "$branch" >/dev/null 2>&1 ||
    die "分支名不合法: $branch"

  if in_linked_worktree; then
    die "当前在 linked worktree 内，请回到主检出再创建 worktree"
  fi

  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  ensure_worktrees_ignored

  # base 缺省取主检出当前分支，不是调用处 HEAD，也不是 origin/main；detached HEAD 兜底用当前提交。
  if [ -z "$base" ]; then
    base="$(git symbolic-ref --quiet --short HEAD || true)"
    [ -n "$base" ] || base="HEAD"
  fi
  local start
  start="$(git rev-parse --verify "$base^{commit}" 2>/dev/null)" ||
    die "基线不存在或不是提交: $base"

  if [ "$fetch" -eq 1 ]; then
    info "→ git fetch origin"
    git fetch origin || die "git fetch origin 失败；加 --no-fetch 可只用本地 refs"
  fi

  # 清陈旧记录，避免目录已被手工删除但 git 仍登记造成的假冲突。
  git worktree prune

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
    info "→ 从 $base 新建分支: $branch"
    git worktree add --no-track -b "$branch" "$abs_path" "$start" >&2
  fi

  if [ "$copy_env" -eq 1 ]; then
    info "→ 从主检出复制 ignored .env* / .dev.vars 快照"
    copy_env_files "$main_root" "$abs_path"
  fi

  info ""
  info "✅ worktree 就绪: ${abs_path}（分支: ${branch}）"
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
  local force=0 with_branch=0 name="" arg
  local positional=()
  for arg in "$@"; do
    case "$arg" in
      --force) force=1 ;;
      --with-branch) with_branch=1 ;;
      -h|--help) usage; exit 0 ;;
      -*) die "未知参数: $arg" ;;
      *) positional+=("$arg") ;;
    esac
  done
  [ "${#positional[@]}" -eq 1 ] || die "用法: remove <name|path> [--force] [--with-branch]"
  name="${positional[0]}"

  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"

  # 允许目录名、分支名（自动拍平）或 .worktrees/ 下的绝对路径。
  local abs_path
  case "$name" in
    "$main_root/$WORKTREES_REL/"*) abs_path="$name" ;;
    /*) die "只允许删除 $main_root/$WORKTREES_REL/ 下的 worktree: $name" ;;
    *) abs_path="$main_root/$WORKTREES_REL/$(flatten "$name")" ;;
  esac

  [ -d "$abs_path" ] || die "找不到 worktree: ${abs_path#"$main_root"/}；用 list 查看"
  local abs_real
  abs_real="$(cd "$abs_path" && pwd -P)"
  local main_real
  main_real="$(cd "$main_root" && pwd -P)"
  [ "$abs_real" = "$main_real" ] && die "拒绝删除主检出: $main_real"
  case "$abs_real" in
    "$main_real/$WORKTREES_REL/"*) ;;
    *) die "只允许删除 $main_real/$WORKTREES_REL/ 下的 worktree: $abs_real" ;;
  esac
  is_registered_worktree "$abs_real" ||
    die "不是已登记的 worktree: $abs_real；先 prune，或手工确认归属"

  # --with-branch：先从 porcelain 反查真实分支名（后缀匹配，规避软链路径差异）。
  local branch=""
  if [ "$with_branch" -eq 1 ]; then
    branch="$(git worktree list --porcelain | awk -v suffix="/${abs_real#"$main_real"/}" '
      $1 == "worktree" { cur = $2 }
      $1 == "branch" && cur ~ (suffix "$") {
        sub("refs/heads/", "", $2); print $2; exit
      }')"
  fi

  # 与 git worktree remove 同判据：任何未提交/未跟踪（ignored 不算）改动都先停。
  if [ "$force" -eq 0 ] && [ -n "$(git -C "$abs_real" status --porcelain)" ]; then
    die "worktree 有未提交改动，已拒绝删除；确认丢弃再加 --force: $abs_real"
  fi

  # 先改名进回收区再后台删：改名瞬间完成，删 node_modules 可能几分钟；
  # 中途被打断只留回收区残骸，由 prune 清理，不会留半删的 worktree。
  local dir_name trash_root trash
  dir_name="${abs_real#"$main_real/$WORKTREES_REL/"}"
  trash_root="$main_real/$WORKTREES_REL/.trash"
  trash="$trash_root/$dir_name-$$"
  mkdir -p "$trash_root"
  mv "$abs_real" "$trash"
  git worktree prune
  if is_registered_worktree "$abs_real"; then
    mv "$trash" "$abs_real"
    die "git 仍登记着该 worktree（可能已 lock），已原样挪回: ${abs_real#"$main_real"/}"
  fi
  nohup rm -rf "$trash" >/dev/null 2>&1 &

  info "✅ 已删除 worktree: ${abs_real#"$main_real"/}（目录在后台清理，分支保留）"

  if [ "$with_branch" -eq 1 ]; then
    if [ -z "$branch" ]; then
      info "⚠️  该 worktree 无关联分支（detached HEAD），跳过删分支"
    elif git branch -d "$branch" 2>/dev/null; then
      info "✅ 已删除分支: $branch"
    else
      info "⚠️  分支 $branch 尚未合并，未删除；确认要删: git branch -D $branch"
    fi
  fi
}

cmd_prune() {
  local main_root
  main_root="$(resolve_main_root)"
  cd "$main_root"
  git worktree prune -v
  rm -rf "$main_root/$WORKTREES_REL/.trash"
  info "✅ 已清理陈旧 worktree 记录与回收区（活跃检出未动）"
}

usage() {
  cat >&2 <<'EOF'
worktree-manager.sh — Sigo 隔离 worktree 管理

  create <branch> [base] [--no-fetch] [--no-env]
      在主检出 .worktrees/<拍平分支名> 建 worktree。
      本地已有分支则挂载，仅有 origin/<branch> 则建跟踪分支，否则从 base 新建；
      base 缺省为主检出当前分支（detached 时用当前提交）。默认先 git fetch origin，
      --no-fetch 跳过；默认复制主检出 ignored .env* / .dev.vars，--no-env 跳过。
      不安装依赖、不动进程；禁止在 linked worktree 内创建。

  list
      列出所有 worktree（主检出 + 链接检出）。

  remove <name|path> [--force] [--with-branch]
      只删 .worktrees 下已登记的 worktree，默认拒绝未提交改动；--force 丢弃改动。
      默认保留分支；--with-branch 才 git branch -d（未合并则跳过并提示）。
      主检出一律拒绝。目录先进 .worktrees/.trash 再后台删，残骸由 prune 清理。

  prune
      清理目录已消失的陈旧 worktree 记录，并清空 .worktrees/.trash。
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
