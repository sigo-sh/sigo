#!/usr/bin/env bash
# PreToolUse hook（Bash）：Linear 建票必须 assign 给建票人（docs/agents/issue-tracker.md「建票一律 assign 给建票人」）。
#
# 拦两种建票入口：
# - `linear issue create` 没带 `--assignee` / `-a`（按出现次数比：一条命令里建多张票，每张都要带）；
# - `linear api` 里的 GraphQL `issueCreate` 没带 `assigneeId`。
# 只认命令位上的调用（行首或 ; & | ( { $( 之后），`grep "linear issue create"` 这类搜索不算。
#
# 预筛同 pre-tool-delegate-driver.sh：Bash 是最高频工具，不含关键字就直接放行，不起 jq。

INPUT=$(cat)

case "$INPUT" in
  *issue*create* | *issueCreate*) ;;
  *) exit 0 ;;
esac

CMD=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty' 2>/dev/null)
[ -z "$CMD" ] && exit 0

AT_CMD='(^|[;&|({]|\$\()[[:space:]]*'

deny() {
  echo "🔒 Linear 建票必须 assign 给建票人：$1" >&2
  echo "修法：$2" >&2
  echo "注意：整条 Bash 都没执行，同一条命令里前面的步骤（如 heredoc 写描述文件）也没跑，改完要整条重跑。" >&2
  echo "规则见 docs/agents/issue-tracker.md「建票一律 assign 给建票人」。" >&2
  exit 2
}

# 只看帮助（`--help`）不建票，放行。不认 `-h`：标题里的 " -h " 会被误当帮助而漏拦。
if printf '%s\n' "$CMD" | grep -qE "${AT_CMD}linear[[:space:]]+issue[[:space:]]+create[^;&|]*[[:space:]]--help([[:space:]]|$)"; then
  exit 0
fi

creates=$(printf '%s\n' "$CMD" | grep -oE "${AT_CMD}linear[[:space:]]+issue[[:space:]]+create([[:space:]]|$)" | wc -l | tr -d ' ')
if [ "$creates" -gt 0 ]; then
  assignees=$(printf '%s\n' "$CMD" | grep -oE "(--assignee([[:space:]]|=)|(^|[[:space:]])-a[[:space:]])" | wc -l | tr -d ' ')
  if [ "$assignees" -lt "$creates" ]; then
    deny "检测到 ${creates} 处 \`linear issue create\`，只有 ${assignees} 处带 assignee。" \
      "每条 \`linear issue create\` 加上 \`--assignee self\`（self = 当前 CLI 认证的账号，即建票人）。"
  fi
fi

if printf '%s\n' "$CMD" | grep -qE "${AT_CMD}linear[[:space:]]+api([[:space:]]|$)" \
  && printf '%s' "$CMD" | grep -q 'issueCreate' \
  && ! printf '%s' "$CMD" | grep -q 'assigneeId'; then
  deny "GraphQL \`issueCreate\` 没带 \`assigneeId\`。" \
    "先用 \`linear api\` 查 \`viewer { id }\` 拿到自己的 user id，填进 \`issueCreate\` 的 \`assigneeId\`；或改用 \`linear issue create --assignee self\`。"
fi

exit 0
