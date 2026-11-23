#!/usr/bin/env bash
# PreToolUse hook（Bash）：zsh 下 `--include=*.ts` 这类未加引号的通配参数会被当作 glob 展开，
# 没有匹配时 zsh（默认 nomatch）直接报 `no matches found` 并跳过整行——同一行里其余搜索全部没跑，
# 容易被误读成「仓库里没有」。命中即拦，提示加引号。
#
# 预筛：不含 `--include=` / `--exclude` 就直接放行，不起 jq。

INPUT=$(cat)

case "$INPUT" in
  *--include=* | *--exclude=* | *--exclude-dir=*) ;;
  *) exit 0 ;;
esac

[ "${SHELL##*/}" = "zsh" ] || exit 0

CMD=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty' 2>/dev/null)
[ -z "$CMD" ] && exit 0

# 值以引号开头即已转义；只拦「= 后直接跟着含 * / ? 的裸词」。
if printf '%s\n' "$CMD" | grep -qE "(^|[[:space:]])--(include|exclude|exclude-dir)=[^\"'[:space:]]*[*?]"; then
  echo "🔒 zsh 会把未加引号的 \`--include=*.x\` 当 glob 展开，无匹配时整行报 no matches found、其余命令不执行。" >&2
  echo "修法：给值加引号，如 --include='*.ts'（或改用 Grep 工具的 glob 参数）。" >&2
  exit 2
fi

exit 0
