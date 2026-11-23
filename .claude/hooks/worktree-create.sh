#!/usr/bin/env bash
# WorktreeCreate hook：接管 Claude Code 内置的 worktree 创建（`claude --worktree`、Agent `isolation: "worktree"`、后台会话），
# 改走 /worktree skill 的 worktree-manager.sh——统一落盘 .worktrees/、拷被忽略的 .env*/.dev.vars、链 .husky/_。
#
# 契约（https://code.claude.com/docs/en/hooks.md#worktreecreate）：stdin JSON 只给 `name`（slug），
# stdout 最后一个非空行 = worktree 绝对路径，其余输出走 stderr；非 0 退出 = 创建失败。
# 分支：claude/<name>；基线：主检出当前分支（日常 = develop，不是内置默认的 origin/HEAD=main）。
# 不 fetch、不装依赖（hook 同步阻塞子 agent 启动）；首次 commit/push 前须 `pnpm install`。
set -euo pipefail

INPUT=$(cat)
NAME=$(printf '%s' "$INPUT" | jq -r '.name // empty' 2>/dev/null)
[ -n "$NAME" ] || { echo "WorktreeCreate: stdin 缺 name" >&2; exit 1; }
# slug 收敛为安全字符集（分支名 / 目录名两用）
NAME=$(printf '%s' "$NAME" | tr -c 'A-Za-z0-9._-' '-')

# 从主检出调用：会话可能在 linked worktree 里，脚本禁止套娃，故先回主根
COMMON=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --git-common-dir)
MAIN_ROOT=$(cd "${CLAUDE_PROJECT_DIR:-$PWD}" && cd "$COMMON" && pwd)
MAIN_ROOT=$(dirname "$MAIN_ROOT")
cd "$MAIN_ROOT"

exec bash ./.agents/skills/worktree/worktree-manager.sh create "claude/$NAME" --no-fetch
