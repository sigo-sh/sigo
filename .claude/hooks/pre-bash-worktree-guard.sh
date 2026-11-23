#!/usr/bin/env bash
# PreToolUse hook（Bash）：禁止手敲 `git worktree add`，一律走 /worktree skill 的 worktree-manager.sh
# （否则缺 .env*/.dev.vars、缺 .husky/_，首次 commit/push 闸挂；落盘位置也不统一）。
# 只认命令位上的调用（行首或 ; & | ( { $( 之后），`grep "git worktree add"` 这类搜索不算。
# 脚本内部的 git worktree add 不经 Bash 工具命令文本，不受影响。

INPUT=$(cat)

case "$INPUT" in
  *worktree*add*) ;;
  *) exit 0 ;;
esac

CMD=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty' 2>/dev/null)
[ -z "$CMD" ] && exit 0

AT_CMD='(^|[;&|({]|\$\()[[:space:]]*'
# 容忍 git 全局选项：-C <dir>、-c k=v、--git-dir=...
GIT_OPTS='(([[:space:]]+-[Cc][[:space:]]+[^[:space:]]+)|([[:space:]]+--[a-z-]+(=[^[:space:]]+)?))*'

if printf '%s\n' "$CMD" | grep -qE "${AT_CMD}git${GIT_OPTS}[[:space:]]+worktree[[:space:]]+add([[:space:]]|$)"; then
  echo "🔒 不要手敲 \`git worktree add\`：建 worktree 一律走 /worktree skill。" >&2
  echo "修法：bash ./.claude/skills/worktree/worktree-manager.sh create <branch> [from-branch] [--no-fetch]" >&2
  echo "（落盘 .worktrees/<拍平名>，自动拷 .env*/.dev.vars、链 .husky/_；子 agent 用 Agent isolation: \"worktree\" 已由 WorktreeCreate hook 接管。）" >&2
  exit 2
fi

exit 0
