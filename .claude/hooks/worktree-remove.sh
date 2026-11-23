#!/usr/bin/env bash
# WorktreeRemove hook：配对 worktree-create.sh。Claude 只在 worktree 无改动时才调本 hook
# （有改动的子 agent worktree 会被保留，须手动 /worktree remove）。
# 删目录 + `git branch -d`（只删已合并分支；无新提交的 claude/<name> 分支随之清掉）。
# 退出 0 = 视为已删除（https://code.claude.com/docs/en/hooks.md#worktreeremove）。
set -euo pipefail

INPUT=$(cat)
WT=$(printf '%s' "$INPUT" | jq -r '.worktree_path // empty' 2>/dev/null)
[ -n "$WT" ] || { echo "WorktreeRemove: stdin 缺 worktree_path" >&2; exit 1; }

COMMON=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --git-common-dir)
MAIN_ROOT=$(cd "${CLAUDE_PROJECT_DIR:-$PWD}" && cd "$COMMON" && pwd)
MAIN_ROOT=$(dirname "$MAIN_ROOT")
cd "$MAIN_ROOT"

exec bash ./.agents/skills/worktree/worktree-manager.sh remove "$WT" --with-branch >&2
