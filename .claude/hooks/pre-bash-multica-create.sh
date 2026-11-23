#!/usr/bin/env bash
# PreToolUse hook（Bash）：Multica 建票必须显式带状态、负责人、项目（ADR-0309 D6；docs/agents/issue-tracker.md「建票契约」）。
#
# 为什么：Multica 默认新票进 `todo`，负责人恰好是 agent 时会立刻开跑；不带项目就挂不上「Sigla 交付」工作流。
# 规则：每一处 `multica issue create` 各自带齐
#   --status、负责人（--assignee / --assignee-id / --assignee-picker）、--project。
# 判定在 multica-create-guard.mjs：引号感知切词，引号里的假 flag 不算数；
# 前缀包装器（env / VAR=… / xargs / sudo / nohup …）先剥掉，`$( )`、反引号、`bash|sh -c`、eval、
# 喂给 shell 的管道文本 / heredoc 递归检查；解析不了一律拦（fail closed）。只会误拦，不会漏拦。
#
# 预筛：Bash 是最高频工具，不含 multica 就直接放行，不起 node。
# 预筛只认 `multica` 一个词（不认 `issue create`）：`issue cre""ate` 这类拼接也要进判定。

INPUT=$(cat)

case "$INPUT" in
  *multica*) ;;
  *) exit 0 ;;
esac

printf '%s' "$INPUT" | node "$(dirname "$0")/multica-create-guard.mjs"
