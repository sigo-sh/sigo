#!/usr/bin/env bash
# PostToolUse hook：对 Claude 刚编辑的文件跑 prettier --write
# 始终 exit 0：prettier 是确定性格式化，失败时静默，绝不阻断 AI

INPUT=$(cat)

# 从 tool_input 提取文件路径（Edit 用 file_path，Write 用 new_file_path）
FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
inp = d.get('tool_input', {})
print(inp.get('file_path', inp.get('new_file_path', '')))
" <<< "$INPUT" 2>/dev/null) || FILE_PATH=""

[ -z "$FILE_PATH" ] && exit 0
[ ! -f "$FILE_PATH" ] && exit 0

# canvas 设计稿源（design-edit 在 scratchpad 工作副本里改稿再发布）：重排会原样发布到 canvas，
# 仓库外路径 .prettierignore 管不到，按扩展名放行
case "$FILE_PATH" in *.dc.html) exit 0 ;; esac

# 锚到子项目根（容器 git 仓库，git rev-parse 会返回容器根而非 hyperliquid-rewrite/）：
# 取 hook 自身位置上两级，与 cwd 无关。
REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || REPO_ROOT="."
cd "$REPO_ROOT"

# --ignore-unknown：prettier 不识别的扩展名（如 .sh / .png）自动跳过
# --ignore-path 默认会读 .prettierignore，TradingView 等已排除的目录不会被改
# 错误丢到 stderr，不影响 stdout（hook 协议要求 stdout 静默）
pnpm exec prettier --write --ignore-unknown --log-level warn "$FILE_PATH" >/dev/null 2>&1 || true

exit 0
