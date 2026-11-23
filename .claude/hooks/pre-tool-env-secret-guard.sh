#!/usr/bin/env bash
# PreToolUse hook（Read|Grep|Bash）：agent 不直接读 `.env*` 的值，也不展开测试密钥变量。
# 资金 / BYOK 只经脚本用（脚本在进程内读、不打印），见 docs/agents/test-resources.md。
# 放行：`.env.example`（入库模板）、只看文件是否存在的 ls / test、不读内容的 cp（worktree 拷 env）。
# 防的是无心之失（递归 grep 扫进 .env.local、pbpaste 回读 key），不防刻意拼路径的绕过。
#
# 预筛：输入里没有 env / pbpaste / 密钥变量名就直接放行，不起 jq。

INPUT=$(cat)

case "$INPUT" in
  *env* | *pbpaste* | *DEV_WALLET_PK* | *BOT_TEST_DEEPSEEK_API_KEY*) ;;
  *) exit 0 ;;
esac

TOOL=$(printf '%s' "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null)

deny() {
  echo "🔒 不直接读 .env* 的值 / 不展开测试密钥（$1）。" >&2
  echo "修法：资金用 \`pnpm -C apps/web testnet:fund <地址>\`，BYOK 用 \`pnpm -C apps/bot byok:paste <udid>\`；缺变量让大佬补。见 docs/agents/test-resources.md" >&2
  exit 2
}

# 命中 `.env` / `.env.local` / `.env.testnet` 等，但不含 `.env.example`
is_env_path() {
  printf '%s' "$1" | grep -E '(^|/)\.env(\.[A-Za-z0-9_-]+)?$' | grep -vqE '\.env\.example$'
}

case "$TOOL" in
  Read)
    FILE=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // empty')
    is_env_path "$FILE" && deny "Read $FILE"
    ;;
  Grep)
    P=$(printf '%s' "$INPUT" | jq -r '.tool_input.path // empty')
    G=$(printf '%s' "$INPUT" | jq -r '.tool_input.glob // empty')
    { is_env_path "$P" || printf '%s' "$G" | grep -qE '^\*?\.env'; } && deny "Grep .env*"
    ;;
  Bash)
    CMD=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty')
    # 展开密钥变量 / 整体打印环境
    if printf '%s' "$CMD" | grep -qE '\$\{?(DEV_WALLET_PK|BOT_TEST_DEEPSEEK_API_KEY)|(^|[;&|[:space:]])(printenv|env)([[:space:]]*($|[;&|>]))'; then
      deny "展开密钥变量 / 打印环境"
    fi
    # byok:paste 后回读剪贴板 = key 原文进上下文
    if printf '%s' "$CMD" | grep -qE 'simctl[[:space:]]+pbpaste|(^|[;&|[:space:]])pbpaste([[:space:]]|$)'; then
      deny "pbpaste 回读剪贴板"
    fi
    # 按密钥变量名递归搜：grep -r / rg -u 会扫进被 gitignore 的 .env.local；改用只搜入库文件的 git grep
    if printf '%s' "$CMD" | grep -qE 'DEV_WALLET_PK|BOT_TEST_DEEPSEEK_API_KEY' &&
      printf '%s' "$CMD" | grep -qE '(^|[;&|[:space:]])(grep[[:space:]]+(-[A-Za-z]*[rR]|--recursive|--dereference-recursive)|rg[[:space:]].*(-u|--no-ignore|--hidden))'; then
      deny "递归搜密钥变量名会扫进 .env.local，改用 git grep"
    fi
    # 读内容的命令 + .env 文件（排除 .env.example）。按 ; & | 切段逐段判：
    # 同一段里既有 .env 路径又有读内容的命令才拦，`ls .env* && grep x src` 这类复合命令不误伤。
    STRIPPED=$(printf '%s' "$CMD" | sed -E 's/\.env\.example//g')
    while IFS= read -r SEG; do
      if printf '%s' "$SEG" | grep -qE '(^|[/[:space:]"'\''=<])\.env(\.[A-Za-z0-9_-]+)?([^A-Za-z0-9_.-]|$)' &&
        printf '%s' "$SEG" | grep -qE '(^|[[:space:](])(cat|less|more|head|tail|grep|rg|ag|sed|awk|bat|strings|xxd|od|hexdump|source|\.|diff|python3?|node[[:space:]]+-e|nl|cut|sort|uniq|tr|base64|open)([[:space:]]|$)'; then
        deny "Bash 读 .env*"
      fi
    done < <(printf '%s\n' "$STRIPPED" | tr ';&|' '\n\n\n')
    ;;
esac

exit 0
