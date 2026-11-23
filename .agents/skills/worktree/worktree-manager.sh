#!/usr/bin/env bash
#
# worktree-manager.sh — git worktree 生命周期管理(create / list / remove / prune)
#
# 用法:
#   bash ./.claude/skills/worktree/worktree-manager.sh create <branch> [from-branch] [--no-fetch]
#   bash ./.claude/skills/worktree/worktree-manager.sh list
#   bash ./.claude/skills/worktree/worktree-manager.sh remove <name> [--force] [--with-branch]
#   bash ./.claude/skills/worktree/worktree-manager.sh prune
#
# 详见同目录 SKILL.md。设计要点:
#   - worktree 落盘到主仓库根的 .worktrees/<拍平名>(分支名斜杠 → 目录名连字符)
#   - create 自动 fetch、解析「本地 / 仅远端 / 全新」三种分支情形、拷贝被忽略的 .env 文件、提示 pnpm install
#   - remove 默认只删目录保留分支;删分支需显式 --with-branch
#
set -euo pipefail

WORKTREES_DIRNAME=".worktrees"

die()  { echo "❌ $*" >&2; exit 1; }
info() { echo "$*" >&2; }

# 分支名 → 目录名(斜杠拍平为连字符)
flatten() { printf '%s' "$1" | tr '/' '-'; }

# 定位主 worktree 根目录。
# 用 --git-common-dir 的父目录,而非 --show-toplevel——后者在 linked worktree 内会返回该 worktree 自身。
resolve_main_root() {
  local common_dir
  common_dir="$(git rev-parse --git-common-dir 2>/dev/null)" || die "不在 git 仓库内"
  common_dir="$(cd "$common_dir" && pwd)"   # 归一为绝对路径(兼容相对返回值)
  dirname "$common_dir"
}

# 当前是否处于某个 linked worktree 内(用于禁止套娃)。需在「原始 cwd」下调用。
in_linked_worktree() {
  [ "$(git rev-parse --git-dir)" != "$(git rev-parse --git-common-dir)" ]
}

# 确保 .worktrees/ 已被 gitignore(新 clone 可能漏配)
ensure_gitignore() {
  local gi="$PWD/.gitignore"   # 调用前已 cd 到主根
  if [ -f "$gi" ] && grep -qE '^\.worktrees/?$' "$gi"; then
    return
  fi
  printf '\n# git worktrees（本地隔离工作区）\n.worktrees/\n' >> "$gi"
  info "→ 已将 .worktrees/ 写入 .gitignore"
}

# 把主树里被忽略的 .env* / .dev.vars 文件拷进新 worktree(排除其它 worktree 与 .env.example)
copy_env() {
  local src_root="$1" dst_root="$2" count=0 rel
  local files
  # 双 pathspec::(glob).env* 命中根级,:(glob)**/.env* 命中嵌套(glob magic 下 * 不跨 /)
  # .dev.vars = apps/server 的本地 wrangler 密钥,同属「不进 git、每份检出都要有」
  # --directory:被忽略的目录(node_modules / 嵌套 worktree / .turbo…)整目录折叠成一行、不递归——
  #   不加时要递归扫全仓忽略文件,实测 25s;加了 0.8s。目录行由下方 [ -f ] 过滤掉
  # grep 过滤:① 排除其它 worktree(.worktrees/ 下也算 ignored-others)② 排除 .env.example
  # 末尾 || true:无匹配时 grep 返回 1,避免 pipefail 误杀
  files="$(cd "$src_root" && git ls-files --others --ignored --exclude-standard --directory \
            -- ':(glob).env*' ':(glob)**/.env*' ':(glob)**/.dev.vars' 2>/dev/null \
            | grep -vE '^\.worktrees/' \
            | grep -vE '(^|/)node_modules/' \
            | grep -vE '(^|/)\.env\.example$' || true)"

  if [ -z "$files" ]; then
    info "→ 无被忽略的 .env 文件需要拷贝"
    return
  fi

  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    # 只拷普通文件:嵌套的 git 仓库/worktree(如 .claude/worktrees/agent-*)会被 ls-files 整个列成
    # 一条以 / 结尾的目录,cp 它会失败,set -e 下整个 create 中断、后面的 env 都拷不到
    [ -f "$src_root/$rel" ] || continue
    mkdir -p "$dst_root/$(dirname "$rel")"
    cp "$src_root/$rel" "$dst_root/$rel"
    info "   cp $rel"
    count=$((count + 1))
  done <<< "$files"
  info "→ 已拷贝 $count 个 env 文件"
}

# 修复 husky commit hook：.husky/_ 被 gitignore，worktree 里缺失
# 建 symlink 指向主树即可，无需拷贝（内容不变）
setup_husky() {
  local main_root="$1" dst_root="$2"
  local src="$main_root/.husky/_"
  local dst="$dst_root/.husky/_"
  [ -d "$src" ] || return 0          # 主树没装 husky，跳过
  [ -e "$dst" ] && return 0          # 已存在，跳过
  ln -s "$src" "$dst"
  info "→ 已链接 .husky/_ → 主树（修复 worktree commit hook）"
}

cmd_create() {
  local fetch=1
  local positional=()
  local a
  for a in "$@"; do
    case "$a" in
      --no-fetch) fetch=0 ;;
      -*)         die "未知参数: $a" ;;
      *)          positional+=("$a") ;;
    esac
  done
  [ "${#positional[@]}" -ge 1 ] || die "用法: create <branch> [from-branch] [--no-fetch]"

  local branch="${positional[0]}"
  local from="${positional[1]:-}"   # 空 = 用主仓当前分支(见下,须等 cd 到主根后再解析)

  # 禁套娃:必须在主仓库内调用(在 cd 到主根之前、用原始 cwd 判断)
  if in_linked_worktree; then
    die "当前在某个 linked worktree 内,请回到主仓库再创建 worktree"
  fi

  local main_root; main_root="$(resolve_main_root)"
  cd "$main_root"

  # from 默认取主仓当前分支(不是 origin/main):日常从 develop 起票,省掉每次手写基线
  if [ -z "$from" ]; then
    from="$(git symbolic-ref --quiet --short HEAD || true)"
    [ -n "$from" ] || from="HEAD"   # detached HEAD 兜底:直接用当前 commit
  fi

  ensure_gitignore

  if [ "$fetch" -eq 1 ]; then
    info "→ git fetch origin ..."
    git fetch origin || info "⚠️  fetch 失败,改用本地 refs 继续"
  fi

  git worktree prune   # 清陈旧记录,避免「目录早被手动删但 git 还记着」造成的假冲突

  local dir_name; dir_name="$(flatten "$branch")"
  local rel_path="$WORKTREES_DIRNAME/$dir_name"
  local abs_path="$main_root/$rel_path"

  [ -e "$abs_path" ] && die "目录已存在: $rel_path(先 remove 或换个分支名)"

  # 分支解析三叉(fetch 之后,远端 ref 已最新)
  if git show-ref --verify --quiet "refs/heads/$branch"; then
    info "→ 挂载已有本地分支:$branch"
    git worktree add "$rel_path" "$branch" >&2
  elif git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    info "→ 基于 origin/$branch 建立跟踪分支:$branch"
    git worktree add --track -b "$branch" "$rel_path" "origin/$branch" >&2
  else
    info "→ 从 $from 新建分支:$branch"
    # --no-track:避免把新分支 upstream 错设成基线分支（否则 push 行为混乱）
    git worktree add --no-track -b "$branch" "$rel_path" "$from" >&2
  fi

  copy_env "$main_root" "$abs_path"
  setup_husky "$main_root" "$abs_path"

  info ""
  info "✅ worktree ready: $abs_path  (branch: $branch)"
  info "   next: cd $rel_path && pnpm install"
  # 契约:stdout 只有这一行绝对路径(其余输出全走 stderr)——WorktreeCreate hook 取 stdout 最后一行当 worktree 路径
  printf '%s\n' "$abs_path"
}

cmd_list() {
  cd "$(resolve_main_root)"
  git worktree list
}

cmd_prune() {
  cd "$(resolve_main_root)"
  git worktree prune -v
  # remove 的后台删除被打断时残留在回收区
  rm -rf "$WORKTREES_DIRNAME/.trash"
  info "✅ 已清理陈旧 worktree 记录"
}

cmd_remove() {
  local force=0 with_branch=0 name="" a
  for a in "$@"; do
    case "$a" in
      --force)       force=1 ;;
      --with-branch) with_branch=1 ;;
      -*)            die "未知参数: $a" ;;
      *)             name="$a" ;;
    esac
  done
  [ -n "$name" ] || die "用法: remove <name> [--force] [--with-branch]"

  local main_root; main_root="$(resolve_main_root)"
  cd "$main_root"

  # 兼容三种入参:目录名 / 分支名(自动拍平)/ .worktrees 下的绝对路径(WorktreeRemove hook 传 worktree_path)
  case "$name" in
    "$main_root/$WORKTREES_DIRNAME/"*) name="${name#"$main_root/$WORKTREES_DIRNAME/"}" ;;
    /*) die "不是本仓 $WORKTREES_DIRNAME/ 下的 worktree: $name" ;;
  esac
  local dir_name; dir_name="$(flatten "$name")"
  local rel_path="$WORKTREES_DIRNAME/$dir_name"
  local abs_path="$main_root/$rel_path"

  [ -d "$abs_path" ] || die "找不到 worktree: $rel_path(用 list 查看现有)"

  # --with-branch:先从 porcelain 反查真实分支名(后缀匹配,规避软链路径差异)
  local branch=""
  if [ "$with_branch" -eq 1 ]; then
    branch="$(git worktree list --porcelain | awk -v suffix="/$rel_path" '
      $1 == "worktree" { cur = $2 }
      $1 == "branch" && cur ~ (suffix "$") {
        sub("refs/heads/", "", $2); print $2; exit
      }')"
  fi

  # 与 git worktree remove 同判据:有改动或未跟踪文件(被忽略的不算)就中止
  if [ "$force" -eq 0 ] && [ -n "$(git -C "$abs_path" status --porcelain)" ]; then
    die "删除失败(有未提交改动);确认要丢弃就加 --force 重试"
  fi

  # 先改名挪进回收区再后台删:改名瞬间完成,删 node_modules 动辄几分钟——
  # 中途被打断也只剩回收区里的残骸(prune 会清),不会留下半删的 worktree
  local trash_root="$main_root/$WORKTREES_DIRNAME/.trash"
  local trash="$trash_root/$dir_name-$$"
  mkdir -p "$trash_root"
  mv "$abs_path" "$trash"
  git worktree prune
  if git worktree list --porcelain | grep -qxF "worktree $abs_path"; then
    mv "$trash" "$abs_path"
    die "git 仍登记着该 worktree(可能已 lock),已原样挪回: $rel_path"
  fi
  nohup rm -rf "$trash" >/dev/null 2>&1 &
  info "✅ 已删除 worktree: $rel_path(目录在后台清理)"

  if [ "$with_branch" -eq 1 ]; then
    if [ -z "$branch" ]; then
      info "⚠️  该 worktree 无关联分支(detached HEAD),跳过删分支"
    elif git branch -d "$branch" 2>/dev/null; then
      info "✅ 已删除分支: $branch"
    else
      info "⚠️  分支 $branch 尚未合并,未删除;确认要删:git branch -D $branch"
    fi
  fi
}

usage() {
  cat >&2 <<'EOF'
worktree-manager.sh — git worktree 生命周期管理

  create <branch> [from-branch] [--no-fetch]
        新建 worktree 到 .worktrees/<拍平名>。
        分支已存在则挂载,仅远端存在则建跟踪分支,全新则从 from-branch(默认=主仓当前分支)切。
        默认先 fetch;拷贝被忽略的 .env 文件;不自动安装依赖,仅提示 pnpm install。

  list  透传 git worktree list

  remove <name> [--force] [--with-branch]
        删除 worktree 目录(name 为 list 中的目录名,也接受分支名或 .worktrees/ 下的绝对路径)。
        默认保留分支、有未提交改动则中止;--force 强删,--with-branch 连带删分支。

  prune 清理陈旧 worktree 记录(git worktree prune)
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
    *) die "未知命令: $cmd(支持 create / list / remove / prune)" ;;
  esac
}

main "$@"
