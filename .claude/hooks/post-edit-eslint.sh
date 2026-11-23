#!/usr/bin/env bash
# PostToolUse hook：对 Claude 刚编辑的 .ts/.tsx 文件跑 ESLint，把违规反馈给 Claude 自愈
# 始终 exit 0：只提供反馈，不阻断工具调用

INPUT=$(cat)

# 从 tool_input 提取文件路径（Edit 用 file_path，Write 用 new_file_path）
FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
inp = d.get('tool_input', {})
print(inp.get('file_path', inp.get('new_file_path', '')))
" <<< "$INPUT" 2>/dev/null) || FILE_PATH=""

# 只检查 .ts/.tsx 源文件，跳过测试文件
[[ ! "$FILE_PATH" =~ \.(ts|tsx)$ ]] && exit 0
[[ "$FILE_PATH" =~ \.(test|spec)\.(ts|tsx)$ ]] && exit 0

# 锚到子项目根（容器 git 仓库，git rev-parse 会返回容器根而非 hyperliquid-rewrite/，
# 那里没有 eslint.config.mjs / node_modules）：取 hook 自身位置上两级，与 cwd 无关。
REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || REPO_ROOT="."
cd "$REPO_ROOT"

# 跑 ESLint，--cache 避免冷启动过慢，|| true 保证脚本不因 lint 失败而中断
# 不加 --max-warnings 0：只上报 error 级违规，避免存量 warn 产生噪音
OUTPUT=$(pnpm exec eslint "$FILE_PATH" --format stylish --cache 2>&1) || true

# 无输出 = 无违规，静默退出
[ -z "$OUTPUT" ] && exit 0
VIOLATIONS=$(echo "$OUTPUT" | grep -E "^\s+[0-9]+:[0-9]+\s+error\s" | head -8)
[ -z "$VIOLATIONS" ] && exit 0

echo "ESLint 在 $(basename "$FILE_PATH") 中发现违规，请修复："
echo ""
echo "$VIOLATIONS"
exit 0
